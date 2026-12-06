"""Look up every instructor on RateMyProfessors; keep a rating only when the page is proven to be theirs.

The RMP gate (claude/RMP_FIX_HANDOFF.md §3; the user's rule, 2026-12-05, revised after the sample): name + USC
school + evidence from the reviews: the same course, a split course (MUCO 233 ~ 233A), a bare course number
("324" ~ LAW 324), or, for the overall rating only, the same subject (rmp_match.py). For each name, exactly as
USC lists it:
  1. search RMP's main USC school (one request; only the top 10 hits are read);
  2. fetch reviews only for hits whose name matches and whose school is USC's, then decide;
  3. if nothing is confirmed there, search all 7 USC sub-schools (7 requests) and decide over those.
Then, in one transaction per name:
  - confirmed: RMP's id, school, own names and department; the overall rating from its reviews; its reviews
    (replacing the row's old ones); a per-course rating for each USC course the reviews were matched to, and
    only those (subject-only evidence gives none); status and evidence;
  - rejected / not found: an existing row is blanked (RMP fields and ratings NULL, reviews and per-course
    rows deleted), with status and evidence. No row is created for such a name;
  - a lookup error (timeout, RMP refused, bad output): nothing is written; next week's run retries it.

The names come from the catalogs given with --json-file (who teaches now). Each name's taught courses come
from the database: every (name, course) in every semester it holds.

--dry-run touches no database (taught courses from --taught-tsv); --report writes every decision as JSON;
--names limits the run to a list. RMP_CLI overrides the CLI command (tests).
"""
import argparse
import csv
import json
import os
import shlex
import subprocess
import sys
import time
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

try:  # run as a script (cron: python database/load_profs.py): this file's folder is on sys.path
    import rmp_match
except ImportError:  # imported as database.load_profs (the tests)
    from database import rmp_match

DEFAULT_CLI = Path(__file__).resolve().parent.parent.parent / "rate_my_prof" / "dist" / "prof_lookup_cli.js"
SEARCH_TIMEOUT = 90    # seconds for one CLI call; a sub-school call makes 7 requests
REVIEWS_TIMEOUT = 180  # seconds for one profile's reviews, 20 per request
GATE_COLUMNS = ("rmp_first_name", "rmp_last_name", "rmp_department", "rmp_match", "rmp_evidence", "rmp_checked_at")
# Circuit breakers (agent default, 2026-12-05). Each name commits on its own, so a broken RMP must stop the
# run early, before it blanks everyone or hammers a refusing server for hours.
ERROR_BREAKER = (50, 0.5)      # after 50 names: stop if half or more failed (RMP refusing or down)
CONFIRM_BREAKER = (200, 0.05)  # after 200 completed lookups: stop if under 5% confirmed (RMP's answers changed)

TAUGHT_SQL = """
    SELECT DISTINCT btrim(i) AS name, c.code, c.semester
    FROM sections s JOIN courses c ON c.id = s.course_id, unnest(s.instructors) i
    WHERE btrim(i) <> ''
"""
CONFIRM_SQL = """
    INSERT INTO professors (
        name, rmp_id, rmp_school_id, rmp_school_name, rmp_first_name, rmp_last_name, rmp_department,
        avg_rating, avg_difficulty, would_take_again_percent,
        rmp_match, rmp_evidence, rmp_checked_at, updated_at
    ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, 'confirmed', %s, %s, CURRENT_TIMESTAMP)
    ON CONFLICT (name) DO UPDATE SET
        rmp_id = EXCLUDED.rmp_id,
        rmp_school_id = EXCLUDED.rmp_school_id,
        rmp_school_name = EXCLUDED.rmp_school_name,
        rmp_first_name = EXCLUDED.rmp_first_name,
        rmp_last_name = EXCLUDED.rmp_last_name,
        rmp_department = EXCLUDED.rmp_department,
        avg_rating = EXCLUDED.avg_rating,
        avg_difficulty = EXCLUDED.avg_difficulty,
        would_take_again_percent = EXCLUDED.would_take_again_percent,
        rmp_match = EXCLUDED.rmp_match,
        rmp_evidence = EXCLUDED.rmp_evidence,
        rmp_checked_at = EXCLUDED.rmp_checked_at,
        updated_at = CURRENT_TIMESTAMP
    RETURNING id
"""
INSERT_REVIEW_SQL = """
    INSERT INTO reviews (professor_id, course_code, quality_rating, difficulty_rating, review_text, date)
    VALUES (%s, %s, %s, %s, %s, %s)
    ON CONFLICT (professor_id, date, review_text) DO NOTHING
"""
INSERT_COURSE_RATING_SQL = """
    INSERT INTO prof_course_ratings (professor_id, course_code, avg_quality, avg_difficulty, num_reviews)
    VALUES (%s, %s, %s, %s, %s)
"""
BLANK_SQL = """
    UPDATE professors SET
        rmp_id = NULL, rmp_school_id = NULL, rmp_school_name = NULL,
        rmp_first_name = NULL, rmp_last_name = NULL, rmp_department = NULL,
        avg_rating = NULL, avg_difficulty = NULL, would_take_again_percent = NULL,
        rmp_match = %s, rmp_evidence = %s, rmp_checked_at = %s, updated_at = CURRENT_TIMESTAMP
    WHERE id = ANY(%s)
"""


def get_db_conn():
    dbname = os.getenv("USC_DB_NAME", "usc_sched")
    user = os.getenv("USC_DB_USER")
    password = os.getenv("USC_DB_PASSWORD")
    host = os.getenv("USC_DB_HOST", "localhost")
    port = int(os.getenv("USC_DB_PORT", "5432"))
    if not user or not password:
        raise RuntimeError("Missing USC_DB_USER/USC_DB_PASSWORD in environment for ingestion script")
    import psycopg2
    return psycopg2.connect(dbname=dbname, user=user, password=password, host=host, port=port)


def calculate_summary(reviews):
    """Calculate summary stats from reviews"""
    if not reviews:
        return {}

    quality_ratings = [r.get("qualityRating") for r in reviews if r.get("qualityRating") is not None]
    difficulty_ratings = [r.get("difficultyRating") for r in reviews if r.get("difficultyRating") is not None]
    would_take_again = [r.get("wouldTakeAgain") for r in reviews if r.get("wouldTakeAgain") is not None]

    return {
        "avgRating": sum(quality_ratings) / len(quality_ratings) if quality_ratings else None,
        "avgDifficulty": sum(difficulty_ratings) / len(difficulty_ratings) if difficulty_ratings else None,
        "wouldTakeAgainPercent": (sum(1 for x in would_take_again if x == 1) / len(would_take_again) * 100) if would_take_again else None
    }


# ─── talking to RMP (through the Node CLI) ───────────────────────────────────

class RmpError(Exception):
    """A lookup that didn't complete. Nothing is written for the name."""


def cli_command() -> list[str]:
    override = os.environ.get("RMP_CLI")
    return shlex.split(override) if override else ["node", str(DEFAULT_CLI)]


class RmpCli:
    """One CLI process per call; counts the HTTP requests the CLI reports making."""

    def __init__(self, command: list[str] | None = None):
        self.command = command or cli_command()
        self.requests = 0

    def _call(self, args: list[str], timeout: int) -> dict:
        try:
            proc = subprocess.run([*self.command, *args], capture_output=True, text=True, timeout=timeout)
        except subprocess.TimeoutExpired:
            raise RmpError(f"no answer within {timeout} s") from None
        except OSError as e:
            raise RmpError(f"can't run the RMP CLI: {e}") from None
        try:
            out = json.loads(proc.stdout)
        except ValueError:
            raise RmpError(f"unreadable CLI output (exit {proc.returncode}): "
                           f"{proc.stdout.strip()[:200]!r} {proc.stderr.strip()[:200]!r}") from None
        if not isinstance(out, dict):
            raise RmpError(f"unexpected CLI output: {proc.stdout.strip()[:200]!r}")
        self.requests += int(out.get("requests") or 0)
        if proc.returncode != 0 or "error" in out:
            raise RmpError(str(out.get("error") or f"CLI exit {proc.returncode}"))
        return out

    def search(self, name: str, school_ids: list[str]) -> list[tuple[str, list[dict]]]:
        """One search per school, the name exactly as given. [(school_id, hits)], in the order asked."""
        args = ["search"]
        for school_id in school_ids:
            args += ["--school", school_id]
        out = self._call([*args, name], SEARCH_TIMEOUT)
        return [(s.get("schoolId"), s.get("hits") or []) for s in out.get("schools") or []]

    def reviews(self, teacher_id: str) -> list[dict]:
        return self._call(["reviews", teacher_id], REVIEWS_TIMEOUT).get("reviews") or []


def fetch_hits(cli: RmpCli, name: str, school_ids: list[str], fetched: dict) -> list[dict]:
    """Search the schools; attach reviews to the hits that need them (`None` = not fetched, not needed)."""
    hits = []
    for _school, school_hits in cli.search(name, school_ids):
        for raw in school_hits[:rmp_match.MAX_HITS]:  # RMP's top 10 only
            hit = dict(raw)
            if not rmp_match.needs_reviews(name, hit):
                hit["reviews"] = None
            elif not (hit.get("numRatings") or 0):
                hit["reviews"] = []  # RMP lists no ratings: nothing to fetch, and nothing to prove a course with
            else:
                if hit["id"] not in fetched:
                    fetched[hit["id"]] = cli.reviews(hit["id"])
                hit["reviews"] = fetched[hit["id"]]
            hits.append(hit)
    return hits


def lookup(cli: RmpCli, name: str, taught: dict, initial_shared: bool = False,
           rules: rmp_match.Rules = rmp_match.DEFAULT_RULES) -> rmp_match.Decision:
    """Main school first; all 7 sub-schools only when the main school confirms nobody (RMP_FIX_HANDOFF.md §3.2)."""
    fetched: dict = {}
    main_hits = fetch_hits(cli, name, [rmp_match.MAIN_SCHOOL_ID], fetched)
    decision = rmp_match.decide(name, taught, main_hits, rules, initial_shared)
    if decision.status == rmp_match.CONFIRMED:
        return decision
    sub_hits = fetch_hits(cli, name, rmp_match.SUB_SCHOOL_IDS, fetched)
    sub = rmp_match.decide(name, taught, sub_hits, rules, initial_shared)
    if sub.status == rmp_match.CONFIRMED:  # the report lists every hit read, the main school's too
        sub.checked = rmp_match.decide(name, taught, main_hits + sub_hits, rules, initial_shared).checked
        return sub
    return rmp_match.decide(name, taught, main_hits + sub_hits, rules, initial_shared)  # best near miss, all 8


# ─── writing ─────────────────────────────────────────────────────────────────

def blank_rows(cur, ids, status: str, evidence: str, checked_at) -> None:
    """Blank professors rows (§3.3): RMP fields and ratings NULL, reviews and per-course rows deleted.

    Rows are kept, not deleted: a missing row would let the engine's `ILIKE '%name%'` fallback land on
    another professor whose name contains this one. The cleanse (cleanse_profs.py) blanks the same way.
    """
    ids = list(ids)
    if not ids:
        return
    cur.execute(BLANK_SQL, (status, evidence, checked_at, ids))
    cur.execute("DELETE FROM reviews WHERE professor_id = ANY(%s)", (ids,))
    cur.execute("DELETE FROM prof_course_ratings WHERE professor_id = ANY(%s)", (ids,))


def write_confirmed(cur, name: str, decision: rmp_match.Decision, checked_at) -> int:
    """The confirmed page's data, as RMP gives it (no COALESCE with the row's old values)."""
    hit = decision.chosen
    reviews = hit.get("reviews") or []
    summary = calculate_summary(reviews)
    school = hit.get("school") or {}
    cur.execute(CONFIRM_SQL, (
        name, hit["id"], school.get("id"), school.get("name"),
        hit.get("firstName"), hit.get("lastName"), hit.get("department"),
        summary.get("avgRating"), summary.get("avgDifficulty"), summary.get("wouldTakeAgainPercent"),
        decision.evidence, checked_at,
    ))
    professor_id = cur.fetchone()[0]
    cur.execute("DELETE FROM reviews WHERE professor_id = %s", (professor_id,))
    rows = [(professor_id, r.get("class"), r.get("qualityRating"), r.get("difficultyRating"),
             r.get("comment"), r.get("date"))
            for r in reviews if r.get("date") and r.get("comment")]  # as before the gate
    if rows:
        cur.executemany(INSERT_REVIEW_SQL, rows)
    cur.execute("DELETE FROM prof_course_ratings WHERE professor_id = %s", (professor_id,))
    course_rows = course_rating_rows(professor_id, decision.course_ratings)
    if course_rows:
        cur.executemany(INSERT_COURSE_RATING_SQL, course_rows)
    return professor_id


def course_rating_rows(professor_id: int, course_ratings: dict) -> list[tuple]:
    """One prof_course_ratings row per USC course the reviews were matched to, keyed by the USC code as the
    catalog writes it ("MUCO 233A"), which is what the engine and the API look up. MUCO233 reviews rate
    MUCO 233A; a review written "324" rates LAW 324."""
    rows = []
    for code, reviews in sorted(course_ratings.items()):
        quality = [r["qualityRating"] for r in reviews if r.get("qualityRating") is not None]
        difficulty = [r["difficultyRating"] for r in reviews if r.get("difficultyRating") is not None]
        if quality:
            rows.append((professor_id, code, sum(quality) / len(quality),
                         sum(difficulty) / len(difficulty) if difficulty else None, len(reviews)))
    return rows


def write_decision(cur, name: str, decision: rmp_match.Decision, checked_at) -> str:
    """'written' (confirmed), 'blanked' (an existing row), or 'no row' (nothing to blank)."""
    if decision.status == rmp_match.CONFIRMED:
        write_confirmed(cur, name, decision, checked_at)
        return "written"
    cur.execute("SELECT id FROM professors WHERE name = %s", (name,))
    row = cur.fetchone()
    if not row:
        return "no row"
    blank_rows(cur, [row[0]], decision.status, decision.evidence, checked_at)
    return "blanked"


def missing_gate_columns(cur) -> list[str]:
    cur.execute("SELECT column_name FROM information_schema.columns "
                "WHERE table_name = 'professors' AND column_name = ANY(%s)", (list(GATE_COLUMNS),))
    present = {r[0] for r in cur.fetchall()}
    return [c for c in GATE_COLUMNS if c not in present]


# ─── inputs ──────────────────────────────────────────────────────────────────

def parse_args(argv=None):
    ap = argparse.ArgumentParser(
        description="Look up every instructor in scraped course catalogs on RateMyProfessors, and keep a rating "
                    "only for a page that passes the gate (name + USC school + a course they taught)."
    )
    ap.add_argument('--json-file', required=True, nargs='+',
                    help='path(s) to usc_<term>_courses.json. Pass the SAME file(s) given to '
                         'load_courses.py, or instructors in the loaded catalog get no ratings. '
                         'With several files, each instructor is looked up once.')
    ap.add_argument('--dry-run', action='store_true',
                    help='decide only: no database connection at all (needs --taught-tsv)')
    ap.add_argument('--taught-tsv',
                    help='with --dry-run: the taught courses, a TSV with name, code, semester columns '
                         '(claude/tools/rmp_taught_export.sql)')
    ap.add_argument('--report', help='write every decision, with its evidence, to this JSON file')
    ap.add_argument('--names', help='only these names (one per line; blank lines and # comments ignored)')
    args = ap.parse_args(argv)
    if args.dry_run and not args.taught_tsv:
        ap.error("--dry-run needs --taught-tsv (it never reads the database)")
    if args.taught_tsv and not args.dry_run:
        ap.error("--taught-tsv is only for --dry-run (a real run reads the taught courses from the database)")
    return args


def collect_instructors(catalogs):
    """Unique, stripped instructor names across one or more scraped catalogs."""
    instructors = set()
    for data in catalogs:
        for course in data.values():
            for section in course.get("sections", []):
                for instr in section.get("instructors") or []:
                    if instr and instr.strip():
                        instructors.add(instr.strip())
    return instructors


def read_names(path) -> list[str]:
    lines = Path(path).read_text().splitlines()
    return [line.strip() for line in lines if line.strip() and not line.strip().startswith("#")]


def read_taught_tsv(path) -> list[tuple[str, str, str]]:
    with open(path, newline="") as f:
        return [(r["name"], r["code"], r["semester"]) for r in csv.DictReader(f, delimiter="\t")]


def exit_code(total, success_count, fatal):
    """Non-zero when the run is unusable: a fatal error, or not one lookup worked.

    Many instructors aren't on RateMyProfessors, so some 'errors' are normal. But
    zero successes out of many means the Node CLI is missing or RMP is refusing us.
    """
    if fatal:
        return 1
    if total and not success_count:
        return 1
    return 0


# ─── the run ─────────────────────────────────────────────────────────────────

def tripped_breaker(tally: Counter) -> str | None:
    attempted = tally["attempted"]
    errors = tally["error"]
    completed = attempted - errors
    confirmed = tally["confirmed_main"] + tally["confirmed_sub"]
    n, limit = ERROR_BREAKER
    if attempted >= n and errors / attempted >= limit:
        return f"{errors} of {attempted} lookups failed: RMP is refusing or failing most requests"
    n, limit = CONFIRM_BREAKER
    if completed >= n and confirmed / completed < limit:
        return (f"only {confirmed} of {completed} names confirmed: RMP's answers may have changed "
                f"(a normal run confirms about a third)")
    return None


def tally_key(decision: rmp_match.Decision) -> str:
    if decision.status == rmp_match.CONFIRMED:
        return f"confirmed_{decision.kind}"  # main | sub; the evidence level is counted separately
    if decision.status == rmp_match.NOT_FOUND:
        return "not_found"
    return f"rejected_{decision.kind}"


def report_entry(name, decision, requests, seconds, previous, outcome):
    chosen = None
    if decision.chosen:
        hit = decision.chosen
        chosen = {k: hit.get(k) for k in ("id", "firstName", "lastName", "school", "department",
                                         "numRatings", "avgRating")}
        chosen["reviews"] = len(hit.get("reviews") or [])
        chosen["computed"] = calculate_summary(hit.get("reviews") or [])
    return {"name": name, "status": decision.status, "kind": decision.kind, "level": decision.level,
            "evidence": decision.evidence, "previous": previous, "write": outcome, "chosen": chosen,
            "course_ratings": {code: len(reviews) for code, reviews in decision.course_ratings.items()},
            "candidates": decision.checked, "requests": requests, "seconds": round(seconds, 2)}


def print_summary(tally: Counter, requests: int, seconds: float, dry_run: bool):
    confirmed = tally["confirmed_main"] + tally["confirmed_sub"]
    no_proof = tally[f"rejected_{rmp_match.NO_REVIEWS}"] + tally[f"rejected_{rmp_match.NO_COURSE}"]
    rejected = sum(v for k, v in tally.items() if k.startswith("rejected_"))
    looked_up = tally["attempted"]
    print(f"\nProcessing complete{' (dry run: nothing written)' if dry_run else ''}:")
    print(f"  names looked up:      {looked_up}")
    print(f"✅ confirmed:           {confirmed} (main USC {tally['confirmed_main']}, "
          f"sub-school {tally['confirmed_sub']})")
    print(f"    by evidence:        same course {tally['level_exact']}, split course {tally['level_split']}, "
          f"bare number {tally['level_number']}, subject only (overall rating only) {tally['level_subject']}")
    print(f"✖ rejected:            {rejected}")
    print(f"    name matches, no proof: {no_proof} (0 reviews {tally[f'rejected_{rmp_match.NO_REVIEWS}']}, "
          f"no review for a course taught here {tally[f'rejected_{rmp_match.NO_COURSE}']})")
    print(f"    evidence a safeguard didn't accept: {tally[f'rejected_{rmp_match.WEAK}']}")
    print(f"    ambiguous (two people pass equally): {tally[f'rejected_{rmp_match.AMBIGUOUS}']}")
    print(f"    school not USC:     {tally[f'rejected_{rmp_match.NOT_USC}']}")
    print(f"    no name matches:    {tally[f'rejected_{rmp_match.NAME_DIFFERS}']}")
    print(f"  not found:            {tally['not_found']}")
    print(f"❌ Errors:              {tally['error']} (nothing written for these)")
    if not dry_run:
        print(f"  rows blanked:         {tally['blanked']}")
        print(f"  lost confirmation:    {tally['lost']}")
    per_name = f"{seconds / looked_up:.2f} s and {requests / looked_up:.1f} requests per name" if looked_up else ""
    print(f"  RMP requests:         {requests} in {seconds / 60:.1f} min ({per_name})")


def main(argv=None):
    args = parse_args(argv)
    catalogs = []
    for json_file in args.json_file:
        print(f"Reading instructors from {json_file}")
        with open(Path(json_file), "r") as f:
            catalogs.append(json.load(f))
    instructors = collect_instructors(catalogs)
    if args.names:
        wanted = read_names(args.names)
        unknown = [n for n in wanted if n not in instructors]
        if unknown:
            print(f"⚠ {len(unknown)} name(s) in {args.names} aren't in the catalogs, skipped: {unknown[:10]}")
        instructors = {n for n in wanted if n in instructors}
    names = sorted(instructors)
    print(f"Found {len(names)} unique instructors.")

    conn = cur = None
    previous: dict = {}
    if args.dry_run:
        taught = rmp_match.taught_index(read_taught_tsv(args.taught_tsv))
        print(f"Dry run: no database. Taught courses for {len(taught)} names from {args.taught_tsv}")
    else:
        conn = get_db_conn()
        cur = conn.cursor()
        missing = missing_gate_columns(cur)
        if missing:
            print(f"✖ professors is missing {', '.join(missing)}: apply "
                  "server/database/migrations/003_rmp_match.sql first. Nothing was looked up or written.")
            cur.close()
            conn.close()
            return 1
        cur.execute(TAUGHT_SQL)
        taught = rmp_match.taught_index(cur.fetchall())
        cur.execute("SELECT name, rmp_match FROM professors")
        previous = dict(cur.fetchall())
        conn.commit()
        print(f"Taught courses for {len(taught)} names, every semester in the database")

    shared = rmp_match.shared_initials(set(taught) | set(names))  # every USC name we hold, all semesters
    cli = RmpCli()
    tally: Counter = Counter()
    entries = []
    fatal = None
    started = time.monotonic()
    try:
        for i, name in enumerate(names, 1):
            tally["attempted"] += 1
            before, t0 = cli.requests, time.monotonic()
            try:
                decision = lookup(cli, name, taught.get(name, {}), shared.get(name, False))
            except Exception as e:  # noqa: BLE001: RmpError, or an answer we can't read; never fatal for the run
                message = str(e) if isinstance(e, RmpError) else f"unexpected {type(e).__name__}: {e}"
                tally["error"] += 1
                print(f"[{i}/{len(names)}] ⚠ {name}: lookup error, nothing written ({message})")
                entries.append({"name": name, "status": "error", "error": message,
                                "requests": cli.requests - before, "seconds": round(time.monotonic() - t0, 2)})
            else:
                outcome = None
                if cur is not None:
                    try:
                        outcome = write_decision(cur, name, decision, datetime.now(timezone.utc).replace(tzinfo=None))
                        conn.commit()
                    except Exception as e:  # noqa: BLE001: one name's DB error mustn't stop the run
                        conn.rollback()
                        tally["error"] += 1
                        print(f"[{i}/{len(names)}] ⚠ {name}: database error, nothing written ({e})")
                        entries.append({"name": name, "status": "error", "error": f"database: {e}",
                                        "requests": cli.requests - before,
                                        "seconds": round(time.monotonic() - t0, 2)})
                        decision = None
                if decision is not None:
                    tally[tally_key(decision)] += 1
                    if decision.level:
                        tally[f"level_{decision.level}"] += 1
                    if outcome == "blanked":
                        tally["blanked"] += 1
                    lost = previous.get(name) == rmp_match.CONFIRMED and decision.status != rmp_match.CONFIRMED
                    if lost:
                        tally["lost"] += 1
                    mark = "✔" if decision.status == rmp_match.CONFIRMED else "✖"
                    print(f"[{i}/{len(names)}] {mark} {name}: {decision.status}, {decision.evidence}"
                          f"{' (lost confirmation)' if lost else ''} [{cli.requests - before} requests]")
                    entries.append(report_entry(name, decision, cli.requests - before,
                                                time.monotonic() - t0, previous.get(name), outcome))
            fatal = tripped_breaker(tally)
            if fatal:
                print(f"\n❌ Stopping early: {fatal}. Names not reached keep their current data.")
                break
    except Exception as e:  # noqa: BLE001
        fatal = f"{type(e).__name__}: {e}"
        print(f"\n❌ Fatal error: {fatal}")
        if conn is not None:
            conn.rollback()
    finally:
        seconds = time.monotonic() - started
        print_summary(tally, cli.requests, seconds, args.dry_run)
        if args.report:
            Path(args.report).write_text(json.dumps({
                "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                "dry_run": args.dry_run, "catalogs": args.json_file, "names": len(names),
                "rmp_requests": cli.requests, "seconds": round(seconds, 1), "fatal": fatal,
                "counts": dict(tally), "decisions": entries,
            }, indent=1))
            print(f"  report:               {args.report}")
        if cur is not None:
            cur.close()
        if conn is not None:
            conn.close()

    success_count = tally["attempted"] - tally["error"]
    code = exit_code(len(names), success_count, fatal)
    if code:
        print("✖ Exiting non-zero: " + (fatal if fatal else
              "no lookup succeeded (is rate_my_prof/dist/prof_lookup_cli.js built? is RMP reachable?)"))
    return code


if __name__ == "__main__":
    sys.exit(main())
