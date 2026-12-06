#!/usr/bin/env python3
"""Golden and contract tests for the C++ scheduling engine.

Runs the engine against a database holding the frozen fixture
(scheduler/tests/fixtures/spring2027.sql) and checks two things:

  bundles   For every course and exclude-full setting in golden/bundles.json, the
            exact set of options `scheduler --dump-bundles` prints.
  contract  Real `--json` multi-course searches from golden/contract.json, checked
            the way the API and the frontend rely on them: the JSON parses, at most
            10 schedules, scores descending, no clashes (rechecked here from the
            JSON), every option in the golden set, clean names and days, the three
            log lines the frontend parses, and two runs giving the same answer.
            A search with "expect_first" also checks the ranking: the first schedule
            must contain those section numbers. And no made-up ratings: a section's
            ratings are null or real values, never 0 for "none".

Known bugs: an entry or check marked with a known bug is reported as a known
failure. If it passes, the run fails ("unexpected pass") so the marker comes off
with its fix, unless all of its bugs are non-strict. Exit status 0 means
everything is as expected, known failures included.

  USC_DB_HOST=localhost USC_DB_PORT=55432 USC_DB_NAME=usc_sched \
  USC_DB_USER=postgres USC_DB_PASSWORD=test \
    python3 scheduler/tests/run_golden.py --binary scheduler/build-test/scheduler --semester 20271
"""
import argparse
import itertools
import json
import os
import re
import signal
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
DAY_NAMES = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")
CONTRACT_LINES = {
    # Parsed by frontend/src/pages/Scheduler.tsx; must stay byte-identical.
    "generator": re.compile(r"^\[Generator\] after spot \d+: \d+ schedules built "
                            r"\(total build time so far: \d+ms\)$"),
    "scoring": re.compile(r"^Scoring schedules\.\.\.$"),
    "total": re.compile(r"^Total scoring time: \d+ms"),
}
NAME = r'[^{}"\\,\s](?:[^{}"\\,]*[^{}"\\,\s])?'
CLEAN_NAMES = re.compile(rf"^(?:{NAME}(?:, {NAME})*)?$")
RATING_PARTS = {"quality", "difficulty", "would_take_again", "course_quality", "course_difficulty"}
CLEAN_DAYS = re.compile(r"^(?:TBA|(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)(?:, (?:Mon|Tue|Wed|Thu|Fri|Sat|Sun))*)$")


NO_PREFERENCES = "no-preference|none|no-preference|0|0"


def preferences(exclude_full, prefs=None):
    # time of day | days off | class length | avoid labs | avoid discussions | exclude full
    return f"{prefs or NO_PREFERENCES}|{1 if exclude_full else 0}"


def run_engine(binary, semester, spots, exclude_full, extra, timeout, prefs=None):
    cmd = [binary, "--semester", semester, "--class-spots", "|".join(spots),
           "--preferences", preferences(exclude_full, prefs)] + extra
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout,
                           errors="replace")
        return p.returncode, p.stdout, p.stderr
    except subprocess.TimeoutExpired:
        return None, "", f"timed out after {timeout}s"


def describe_exit(code, stderr):
    if code is None:
        return stderr
    if code < 0:
        try:
            name = signal.Signals(-code).name
        except ValueError:
            name = f"signal {-code}"
        what = f"crashed ({name})"
    else:
        what = f"exit {code}"
        if code > 128:
            what += f" (signal {code - 128})"
    tail = [l for l in stderr.strip().splitlines() if l.strip()][-1:]
    return what + (f": {tail[0][:200]}" if tail else "")


def canon(options):
    return sorted(tuple(sorted(o)) for o in options)


def hours(t):
    m = re.fullmatch(r"\s*(\d{1,2}):(\d{2}) ?(am|pm)\s*", t)
    if not m:
        return None
    h, mi, ap = int(m.group(1)), int(m.group(2)), m.group(3)
    if ap == "pm" and h < 12:
        h += 12
    if ap == "am" and h == 12:
        h = 0
    return h + mi / 60.0


def meeting(section):
    """(days, start, end) from the JSON the API forwards; None when TBA."""
    days = set(re.findall(r"Mon|Tue|Wed|Thu|Fri|Sat|Sun", section.get("days", "")))
    parts = section.get("time", "TBA").split("-")
    if len(parts) != 2:
        return None
    start, end = hours(parts[0]), hours(parts[1])
    if not days or start is None or end is None:
        return None
    return days, start, end


def overlap(a, b):
    return bool(a[0] & b[0]) and a[1] < b[2] and b[1] < a[2]


class Outcome:
    def __init__(self, ok, detail=""):
        self.ok, self.detail = ok, detail


def classify(outcome, bugs, legend):
    """-> (status, counts as an error?)"""
    unknown = [b for b in bugs if b not in legend]
    if unknown:
        return f"ERROR unknown bug marker {unknown}", True
    if not bugs:
        return ("ok", False) if outcome.ok else ("FAIL", True)
    if not outcome.ok:
        return "known", False
    if all(not legend[b].get("strict", True) for b in bugs):
        return "ok (known bug didn't show)", False
    return "UNEXPECTED PASS: remove the marker", True


# ── bundles ──────────────────────────────────────────────────────────────────

def bundle_outcome(entry, code, out, err, fixture_sections):
    if code != 0:
        return Outcome(False, describe_exit(code, err)), None
    try:
        doc = json.loads(out)
        course = next(c for c in doc["courses"] if c["code"] == entry["course"])
    except (ValueError, KeyError, StopIteration) as e:
        return Outcome(False, f"unreadable --dump-bundles output ({e})"), None
    if course["sections_in_db"] != fixture_sections:
        return None, (f"{entry['course']}: the database has {course['sections_in_db']} sections, "
                      f"the fixture {fixture_sections}. Is the fixture loaded?")
    got, want = canon(course["options"]), canon(entry["expected"])
    if got == want:
        return Outcome(True, f"{len(got)} options"), None
    missing = [o for o in want if o not in got]
    extra = [o for o in got if o not in want]
    detail = f"got {len(got)} options, expected {len(want)}"
    if missing:
        detail += f"; missing {len(missing)}, e.g. {' + '.join(missing[0])}"
    if extra:
        detail += f"; extra {len(extra)}, e.g. {' + '.join(extra[0])}"
    return Outcome(False, detail), None


def run_bundles(args, golden, legend):
    print(f"bundles: {len(golden['entries'])} entries (golden/bundles.json)")
    errors = known = 0
    for e in golden["entries"]:
        code, out, err = run_engine(args.binary, args.semester, [e["course"]], e["exclude_full"],
                                    ["--dump-bundles"], args.timeout)
        outcome, fixture_error = bundle_outcome(e, code, out, err,
                                                golden["sections_in_fixture"][e["course"]])
        if fixture_error:
            print(f"  FIXTURE  {fixture_error}")
            return errors + 1, known
        bugs = e.get("known_bug", [])
        status, is_error = classify(outcome, bugs, legend)
        errors += is_error
        known += status == "known"
        label = f"{e['course']:<10} exclude-full {'on ' if e['exclude_full'] else 'off'}"
        marker = f" [{', '.join(bugs)}]" if bugs else ""
        print(f"  {status:<7} {label}{marker}  {outcome.detail}")
    return errors, known


# ── contract ─────────────────────────────────────────────────────────────────

def extract_json(stdout):
    """The same slice server.js takes: from '{"schedules":' to the last ']}'."""
    start = stdout.find('{"schedules":')
    if start < 0:
        return None, stdout
    end = stdout.rfind("]}") + 2
    return stdout[start:end], stdout[:start]


def contract_checks(search, runs, golden_by_course):
    """runs: [(code, stdout, stderr), ...] -> {check: Outcome}"""
    checks = {}
    code, out, err = runs[0]
    raw, logs = extract_json(out)
    checks["exit_ok"] = Outcome(code == 0 and raw is not None,
                                "" if code == 0 else describe_exit(code, err))
    try:
        doc = json.loads(raw) if raw else None
        schedules = doc["schedules"]
        checks["valid_json"] = Outcome(True)
    except (ValueError, TypeError, KeyError) as e:
        checks["valid_json"] = Outcome(False, f"no parsable schedules JSON ({e})")
        return checks

    n = len(schedules)
    want_min = search.get("min_schedules", 1)
    checks["min_schedules"] = Outcome(n >= want_min, f"{n} schedules, need at least {want_min}")
    checks["max_10"] = Outcome(n <= 10, f"{n} schedules")
    scores = [s["score"] for s in schedules]
    checks["scores_descending"] = Outcome(scores == sorted(scores, reverse=True), f"scores {scores}")

    if search.get("expect_first"):
        # The ranking itself: the best schedule must contain these sections (each worked out by hand
        # from the fixture's invented ratings; contract.json says how in the search's "why").
        want = search["expect_first"]
        top = schedules[0]["classes"] if schedules else []
        got = {x["section_number"] for c in top for x in c["sections"]}
        shown = "; ".join(f"{c['code']} {' + '.join(x['section_number'] for x in c['sections'])}" for c in top)
        checks["expect_first"] = Outcome(all(n in got for n in want),
                                         f"first schedule: {shown or 'none'}; expected it to contain {' + '.join(want)}")

    clash, not_golden, bad_names, bad_days = [], [], [], []
    for i, s in enumerate(schedules, 1):
        sections = [(c["code"], x) for c in s["classes"] for x in c["sections"]]
        for (ca, a), (cb, b) in itertools.combinations(sections, 2):
            ma, mb = meeting(a), meeting(b)
            if ma and mb and overlap(ma, mb):
                clash.append(f"schedule {i}: {ca} {a['section_number']} and {cb} {b['section_number']} "
                             f"overlap ({a['days']} {a['time']} / {b['days']} {b['time']})")
        for c in s["classes"]:
            option = tuple(sorted(x["section_number"] for x in c["sections"]))
            allowed = golden_by_course.get((c["code"], search["exclude_full"]))
            if allowed is None:
                not_golden.append(f"{c['code']} has no golden entry")
            elif option not in allowed:
                not_golden.append(f"schedule {i}: {c['code']} {' + '.join(option)}")
            for x in c["sections"]:
                if not CLEAN_NAMES.match(x["instructor"]):
                    bad_names.append(f"{x['section_number']}: {x['instructor']!r}")
                days = x["days"]
                tokens = days.split(", ")
                if not CLEAN_DAYS.match(days) or len(set(tokens)) != len(tokens):
                    bad_days.append(f"{x['section_number']}: {days!r}")
    # No made-up ratings (the sprint's Phase 1C): a section's ratings are null (nobody rated, or
    # TBA) or the five parts, each a real value or null. RMP's ratings and difficulties run 1-5,
    # so a 0 is a made-up "none"; would-take-again 0% is a real answer. Same for the averages.
    made_up = []
    for i, s in enumerate(schedules, 1):
        for key in ("avgProfRating", "avgDifficulty"):
            v = s.get(key)
            if v is not None and not (isinstance(v, (int, float)) and v > 0):
                made_up.append(f"schedule {i}: {key} {v!r}")
        for c in s["classes"]:
            for x in c["sections"]:
                r = x.get("ratings")
                if r is None:
                    continue
                if not x["instructor"]:
                    made_up.append(f"{x['section_number']} (TBA): ratings {r}")
                elif not isinstance(r, dict) or set(r) != RATING_PARTS:
                    made_up.append(f"{x['section_number']}: ratings {r}")
                elif any(v is not None and (not isinstance(v, (int, float)) or v < 0
                                            or (k != "would_take_again" and v == 0))
                         for k, v in r.items()):
                    made_up.append(f"{x['section_number']}: ratings {r}")
    first = lambda xs: f"{len(xs)}, e.g. {xs[0]}" if xs else ""
    checks["no_made_up_ratings"] = Outcome(not made_up, first(sorted(set(made_up))))
    checks["clash_free"] = Outcome(not clash, first(clash))
    checks["golden_options"] = Outcome(not not_golden, first(not_golden))
    checks["clean_names"] = Outcome(not bad_names, first(sorted(set(bad_names))))
    checks["clean_days"] = Outcome(not bad_days, first(sorted(set(bad_days))))

    lines = logs.splitlines()
    wanted = ["scoring", "total"] + (["generator"] if len(search["spots"]) > 1 else [])
    missing = [k for k in wanted if not any(CONTRACT_LINES[k].match(l) for l in lines)]
    checks["log_lines"] = Outcome(not missing or n == 0, f"missing {missing}" if missing else "")

    raw2, _ = extract_json(runs[1][1])
    checks["repeatable"] = Outcome(raw2 == raw, "" if raw2 == raw else "the second run returned a different answer")
    return checks, len(lines)


def run_contract(args, golden, contract, legend):
    golden_by_course = {}
    for e in golden["entries"]:
        golden_by_course[(e["course"], e["exclude_full"])] = {tuple(sorted(o)) for o in e["expected"]}
    print(f"contract: {len(contract['searches'])} searches (golden/contract.json)")
    errors = known = 0
    for search in contract["searches"]:
        runs = [run_engine(args.binary, args.semester, search["spots"], search["exclude_full"],
                           ["--json"], args.timeout, search.get("preferences")) for _ in range(2)]
        result = contract_checks(search, runs, golden_by_course)
        checks, log_lines = result if isinstance(result, tuple) else (result, 0)
        prefs = f", preferences {search['preferences']}" if search.get("preferences") else ""
        print(f"  {search['name']}: {' | '.join(search['spots'])}, exclude-full "
              f"{'on' if search['exclude_full'] else 'off'}{prefs}; {log_lines} log lines before the JSON")
        marked = search.get("known", {})
        for name in list(checks) + [k for k in marked if k not in checks]:
            outcome = checks.get(name, Outcome(False, "not run (an earlier check failed)"))
            bugs = marked.get(name, [])
            status, is_error = classify(outcome, bugs, legend)
            errors += is_error
            known += status == "known"
            if status != "ok" or args.verbose:
                marker = f" [{', '.join(bugs)}]" if bugs else ""
                detail = "" if outcome.ok else f"  {outcome.detail}"
                print(f"    {status:<7} {name}{marker}{detail}")
        passed = [n for n in checks if checks[n].ok and not marked.get(n)]
        if not args.verbose:
            print(f"    ok      {', '.join(passed)}")
    return errors, known


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--binary", required=True, help="the scheduler executable to test")
    ap.add_argument("--semester", default="20271")
    ap.add_argument("--golden", default=os.path.join(HERE, "golden", "bundles.json"))
    ap.add_argument("--contract", default=os.path.join(HERE, "golden", "contract.json"))
    ap.add_argument("--only", choices=("bundles", "contract"))
    ap.add_argument("--timeout", type=int, default=180, help="seconds per engine run")
    ap.add_argument("-v", "--verbose", action="store_true")
    args = ap.parse_args()
    if not os.access(args.binary, os.X_OK):
        sys.exit(f"not an executable: {args.binary}")

    with open(args.golden) as f:
        golden = json.load(f)
    with open(args.contract) as f:
        contract = json.load(f)
    legend = dict(golden.get("bugs", {}))
    legend.update(contract.get("bugs", {}))

    errors = known = 0
    if args.only in (None, "bundles"):
        e, k = run_bundles(args, golden, legend)
        errors, known = errors + e, known + k
    if args.only in (None, "contract"):
        e, k = run_contract(args, golden, contract, legend)
        errors, known = errors + e, known + k

    print(f"\n{'FAILED' if errors else 'OK'}: {errors} unexpected result(s), {known} known failure(s)")
    by_phase = {}
    for name, bug in sorted(legend.items()):
        by_phase.setdefault(bug.get("fixed_in", "?"), []).append(name)
    print("known bugs: " + "; ".join(f"{p}: {', '.join(n)}" for p, n in sorted(by_phase.items())))
    sys.exit(1 if errors else 0)


if __name__ == "__main__":
    main()
