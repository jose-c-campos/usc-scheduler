"""The ratings loader with the RMP gate (database/load_profs.py), driven by a fake RMP CLI: no request leaves.

Two parts:
- the lookup flow, as a dry run (no database): which searches and review fetches happen, in what order;
- the writes, against a real Postgres: a fresh database per test with migrations 002 + 003, the David
  profile's mess loaded, then the loader run and the rows checked, including with the engine's own queries.
  Set TEST_POSTGRES_DSN (any database on a server where the user may CREATE DATABASE) to run them.
  CI sets it (python-tests' Postgres service); locally they're skipped without it.
"""
import json
import shlex
import sys
from collections import Counter
from pathlib import Path

import pytest

from app.tests.pgtest import apply_003, sql
from database import load_profs, rmp_match
from database.rmp_match import MAIN_SCHOOL_ID, SUB_SCHOOL_IDS

FAKE_CLI = Path(__file__).parent / "fixtures" / "fake_rmp_cli.py"
LAW = "U2Nob29sLTEzMTAz"
OTHER = "U2Nob29sLTk5OTk="


def hit(teacher_id, first, last, school=MAIN_SCHOOL_ID, n=3, department="Philosophy"):
    return {"id": teacher_id, "firstName": first, "lastName": last, "department": department,
            "school": {"id": school, "name": rmp_match.USC_SCHOOLS.get(school, "Some Other University")},
            "avgRating": 4.0, "numRatings": n}


def review(cls, quality=5, difficulty=2, wta=1, date="2025-04-01 00:00:00 +0000 UTC", comment="Clear lectures."):
    return {"id": f"R-{cls}-{quality}-{date}", "class": cls, "qualityRating": quality,
            "difficultyRating": difficulty, "wouldTakeAgain": wta, "date": date, "comment": comment}


ALBERTSON_REVIEWS = [review("PHIL317", 5, 2), review("CORE102", 4, 3, date="2024-10-01 00:00:00 +0000 UTC"),
                     review("ARLT100", 5, 1, wta=0, date="2023-03-01 00:00:00 +0000 UTC")]


class Run:
    """One loader run against a fake RMP world: the exit code, the report and every CLI call made."""

    def __init__(self, tmp_path, monkeypatch, world, taught_rows, catalog_names):
        self.tmp = tmp_path
        (tmp_path / "world.json").write_text(json.dumps(world))
        self.log = tmp_path / "calls.jsonl"
        monkeypatch.setenv("FAKE_RMP_WORLD", str(tmp_path / "world.json"))
        monkeypatch.setenv("FAKE_RMP_LOG", str(self.log))
        monkeypatch.setenv("RMP_CLI", f"{shlex.quote(sys.executable)} {shlex.quote(str(FAKE_CLI))}")
        catalog = {f"TEST {i}": {"sections": [{"instructors": [name]}]} for i, name in enumerate(catalog_names)}
        self.catalog = tmp_path / "usc_20271_courses.json"
        self.catalog.write_text(json.dumps(catalog))
        self.taught = tmp_path / "taught.tsv"
        self.taught.write_text("name\tcode\tsemester\n" + "".join(f"{n}\t{c}\t{s}\n" for n, c, s in taught_rows))
        self.report_path = tmp_path / "report.json"

    def __call__(self, *extra, dry_run=True):
        argv = ["--json-file", str(self.catalog), "--report", str(self.report_path), *extra]
        if dry_run:
            argv += ["--dry-run", "--taught-tsv", str(self.taught)]
        self.code = load_profs.main(argv)
        self.report = json.loads(self.report_path.read_text()) if self.report_path.exists() else None
        return self

    @property
    def calls(self):
        return [json.loads(line) for line in self.log.read_text().splitlines()] if self.log.exists() else []

    def decision(self, name):
        return next(d for d in self.report["decisions"] if d["name"] == name)


@pytest.fixture
def run(tmp_path, monkeypatch):
    def make(world, taught_rows, names):
        return Run(tmp_path, monkeypatch, world, taught_rows, names)
    return make


# ─── the lookup flow (dry runs, no database) ─────────────────────────────────

def test_a_name_confirmed_at_the_main_school_never_searches_the_sub_schools(run):
    r = run({"search": {"David Albertson": {MAIN_SCHOOL_ID: [hit("T-ALB", "David", "Albertson")]}},
             "reviews": {"T-ALB": ALBERTSON_REVIEWS}},
            [("David Albertson", "PHIL 317", "20271")], ["David Albertson"])()
    assert r.code == 0
    assert r.calls == [["search", "--school", MAIN_SCHOOL_ID, "David Albertson"], ["reviews", "T-ALB"]]
    d = r.decision("David Albertson")
    assert (d["status"], d["kind"], d["evidence"]) == ("confirmed", "main", "name + USC main + course PHIL 317 (20271)")
    assert d["chosen"]["computed"]["avgRating"] == pytest.approx(14 / 3)
    assert (d["requests"], r.report["rmp_requests"]) == (2, 2)


def test_an_unconfirmed_name_searches_all_seven_sub_schools_in_order(run):
    r = run({"search": {"Lena Law": {MAIN_SCHOOL_ID: [hit("T-X", "Lena", "Lawson")],
                                     LAW: [hit("T-LAW", "Lena", "Law", school=LAW, department="Law")]}},
             "reviews": {"T-LAW": [review("LAW559")]}},
            [("Lena Law", "LAW 559", "20263")], ["Lena Law"])()
    searches = [c for c in r.calls if c[0] == "search"]
    assert searches[0] == ["search", "--school", MAIN_SCHOOL_ID, "Lena Law"]
    assert searches[1] == ["search", *[a for s in SUB_SCHOOL_IDS for a in ("--school", s)], "Lena Law"]
    assert len(searches) == 2
    d = r.decision("Lena Law")
    assert (d["status"], d["kind"]) == ("confirmed", "sub")
    assert d["evidence"] == "name + USC School of Law + course LAW 559 (20263)"
    assert d["requests"] == 1 + 7 + 1


def test_the_name_is_searched_exactly_as_usc_lists_it(run):
    """The user, 2026-12-05: search "D. Sokol" as written, one search per school, never a guessed full name."""
    r = run({"search": {"D. Sokol": {MAIN_SCHOOL_ID: [hit("T-SOK", "Daniel", "Sokol", department="Law")]}},
             "reviews": {"T-SOK": [review("ECON100")]}},
            [("D. Sokol", "LAW 600", "20271")], ["D. Sokol"])()
    searches = [c for c in r.calls if c[0] == "search"]
    schools = [c[i + 1] for c in searches for i, a in enumerate(c) if a == "--school"]
    assert schools == [MAIN_SCHOOL_ID, *SUB_SCHOOL_IDS]                       # each school exactly once
    assert all(c[-1] == "D. Sokol" for c in searches)                         # the text as written
    assert not any("Daniel" in " ".join(c) for c in r.calls)
    d = r.decision("D. Sokol")
    assert (d["status"], d["kind"]) == ("rejected", "no_course")              # the initial matched; no course did


def test_only_rmps_top_ten_hits_are_read(run):
    strangers = [hit(f"T-{i}", "Someone", f"Else{i}") for i in range(10)]
    eleventh = hit("T-ELEVENTH", "Pat", "Late")
    r = run({"search": {"Pat Late": {MAIN_SCHOOL_ID: [*strangers, eleventh]}},
             "reviews": {"T-ELEVENTH": [review("WRIT150")]}},
            [("Pat Late", "WRIT 150", "20271")], ["Pat Late"])()
    assert ["reviews", "T-ELEVENTH"] not in r.calls
    d = r.decision("Pat Late")
    assert d["status"] == "rejected" and len(d["candidates"]) == 10


def test_reviews_are_fetched_only_for_usc_hits_whose_name_matches(run):
    r = run({"search": {"Erin Exact": {MAIN_SCHOOL_ID: [hit("T-STRANGER", "Erik", "Exacto"),
                                                        hit("T-ELSEWHERE", "Erin", "Exact", school=OTHER)]}},
             "reviews": {"T-STRANGER": [review("WRIT150")], "T-ELSEWHERE": [review("WRIT150")]}},
            [("Erin Exact", "WRIT 150", "20271")], ["Erin Exact"])()
    assert not [c for c in r.calls if c[0] == "reviews"]
    assert r.decision("Erin Exact")["kind"] == "school_not_usc"


def test_a_page_rmp_lists_with_no_ratings_needs_no_reviews_request(run):
    r = run({"search": {"Erin Exact": {MAIN_SCHOOL_ID: [hit("T-ERIN", "Erin", "Exact", n=0)]}}},
            [("Erin Exact", "WRIT 150", "20271")], ["Erin Exact"])()
    assert not [c for c in r.calls if c[0] == "reviews"]
    d = r.decision("Erin Exact")
    assert (d["status"], d["kind"]) == ("rejected", "no_reviews")
    assert d["evidence"] == "name matches (Erin Exact, USC main), 0 reviews"


def test_nobody_anywhere_is_not_found(run):
    r = run({}, [("Nora Nobody", "CHEM 105A", "20271")], ["Nora Nobody"])()
    d = r.decision("Nora Nobody")
    assert (d["status"], d["requests"]) == ("not_found", 8)


def test_a_lookup_error_is_counted_and_the_run_goes_on(run):
    r = run({"search": {"David Albertson": {MAIN_SCHOOL_ID: [hit("T-ALB", "David", "Albertson")]}},
             "reviews": {"T-ALB": ALBERTSON_REVIEWS}, "errors": {"search:Ethan Error": "RMP HTTP 503"}},
            [("David Albertson", "PHIL 317", "20271"), ("Ethan Error", "HIST 100", "20271")],
            ["David Albertson", "Ethan Error"])()
    assert r.code == 0
    assert r.decision("Ethan Error") == {"name": "Ethan Error", "status": "error", "error": "RMP HTTP 503",
                                         "requests": 1, "seconds": r.decision("Ethan Error")["seconds"]}
    assert r.report["counts"]["error"] == 1 and r.report["counts"]["confirmed_main"] == 1


def test_an_unreadable_hit_is_that_names_error_not_the_runs(run):
    broken = {"firstName": "David", "lastName": "Albertson", "school": {"id": MAIN_SCHOOL_ID}, "numRatings": 3}
    r = run({"search": {"David Albertson": {MAIN_SCHOOL_ID: [broken]},
                        "Nora Nobody": {}}},
            [("David Albertson", "PHIL 317", "20271")], ["David Albertson", "Nora Nobody"])()
    assert r.decision("David Albertson")["status"] == "error"
    assert "unexpected KeyError" in r.decision("David Albertson")["error"]
    assert r.decision("Nora Nobody")["status"] == "not_found" and r.code == 0


def test_a_run_where_every_lookup_fails_exits_non_zero(run):
    r = run({"errors": {"search:Ethan Error": "RMP HTTP 403"}}, [], ["Ethan Error"])()
    assert r.code == 1


def test_names_limits_the_run_to_a_list(run, capsys):
    r = run({}, [], ["Nora Nobody", "Ann Other"])
    names = r.tmp / "names.txt"
    names.write_text("# the sample\nNora Nobody\n\nNot In Catalog\n")
    r("--names", str(names))
    assert [d["name"] for d in r.report["decisions"]] == ["Nora Nobody"]
    assert "Not In Catalog" in capsys.readouterr().out


def test_dry_run_and_taught_tsv_go_together():
    with pytest.raises(SystemExit):
        load_profs.parse_args(["--json-file", "f.json", "--dry-run"])
    with pytest.raises(SystemExit):
        load_profs.parse_args(["--json-file", "f.json", "--taught-tsv", "t.tsv"])


@pytest.mark.parametrize("tally, trips", [
    (Counter(attempted=49, error=49), False),                       # too early to judge
    (Counter(attempted=50, error=25), True),                        # half failed: RMP refusing
    (Counter(attempted=50, error=24), False),
    (Counter(attempted=200, rejected_name_differs=191, confirmed_main=9), True),   # under 5% confirmed
    (Counter(attempted=200, rejected_name_differs=190, confirmed_main=10), False),
    (Counter(attempted=120, not_found=120), False),                 # a sample run is too small to judge
])
def test_circuit_breakers(tally, trips):
    assert bool(load_profs.tripped_breaker(tally)) is trips


def test_the_breaker_stops_the_run(run, monkeypatch):
    monkeypatch.setattr(load_profs, "ERROR_BREAKER", (2, 0.5))
    names = ["A One", "B Two", "C Three"]
    r = run({"errors": {f"search:{n}": "RMP HTTP 429" for n in names}}, [], names)()
    assert r.code == 1 and len(r.report["decisions"]) == 2 and "refusing" in r.report["fatal"]


# ─── the writes (a real Postgres) ────────────────────────────────────────────

# Who teaches what: Albertson teaches PHIL 317 now and taught CORE 102 only in Fall 2025 (an older term).
TEACHING = [("PHIL 317", "20271", "David Albertson"), ("CORE 102", "20253", "David Albertson"),
            ("MUJZ 141B", "20271", "David Arnay"), ("ASTE 291", "20271", "David Barnhart"),
            ("WRIT 150", "20271", "Erin Exact"), ("HIST 100", "20271", "Ethan Error"),
            ("CHEM 105A", "20271", "Nora Nobody")]
NOW_TEACHING = sorted({name for _code, semester, name in TEACHING if semester == "20271"})


def load_the_david_mess(conn):
    """Today's prod shape: three Davids hold one RMP page (4.65), each with a copy of its reviews and per-course
    rows; Erin, Ethan and Nora hold pages of their own from before the gate."""
    for code, semester, name in TEACHING:
        (course_id,) = sql(conn, "INSERT INTO courses (code, semester) VALUES (%s, %s) "
                                 "ON CONFLICT (code, semester) DO UPDATE SET code = EXCLUDED.code RETURNING id",
                           (code, semester))[0]
        sql(conn, "INSERT INTO sections (course_id, section_number, type, instructors) VALUES (%s, %s, 'Lecture', %s)",
            (course_id, f"{course_id}0", [name]))
    old = [("David Albertson", "T-ALB", 4.65), ("David Arnay", "T-ALB", 4.65), ("David Barnhart", "T-ALB", 4.65),
           ("Erin Exact", "T-OLD-ERIN", 3.0), ("Ethan Error", "T-ETHAN", 2.5), ("Nora Nobody", "T-NORA", 4.0)]
    for name, rmp_id, rating in old:
        (pid,) = sql(conn, "INSERT INTO professors (name, rmp_id, rmp_school_id, rmp_school_name, avg_rating, "
                           "avg_difficulty, would_take_again_percent) VALUES (%s, %s, %s, 'University of Southern "
                           "California', %s, 2.0, 98) RETURNING id", (name, rmp_id, MAIN_SCHOOL_ID, rating))[0]
        for i, code in enumerate(["PHIL317", "REL125", "FSEM100"]):
            sql(conn, "INSERT INTO reviews (professor_id, course_code, quality_rating, difficulty_rating, "
                      "review_text, date) VALUES (%s, %s, 5, 2, %s, %s)", (pid, code, f"old review {i}", f"2020-0{i + 1}-01"))
        sql(conn, "INSERT INTO prof_course_ratings (professor_id, course_code, avg_quality, avg_difficulty, "
                  "num_reviews) SELECT professor_id, course_code, avg(quality_rating), avg(difficulty_rating), count(*) "
                  "FROM reviews WHERE professor_id = %s GROUP BY 1, 2", (pid,))


GATE_WORLD = {
    "search": {
        # RMP returns Albertson's page for every David: the old loader kept it for all three.
        "David Albertson": {MAIN_SCHOOL_ID: [hit("T-ALB", "David", "Albertson", n=3)]},
        "David Arnay": {MAIN_SCHOOL_ID: [hit("T-ALB", "David", "Albertson", n=3)]},
        "David Barnhart": {MAIN_SCHOOL_ID: [hit("T-ALB", "David", "Albertson", n=3)]},
        "Erin Exact": {MAIN_SCHOOL_ID: [hit("T-ERIN", "Erin", "Exact", n=0, department="Writing")]},
        # Nora Nobody: RMP returns nobody anywhere.
    },
    "reviews": {"T-ALB": ALBERTSON_REVIEWS},
    "errors": {"search:Ethan Error": "RMP HTTP 503"},
}


def professor(conn, name):
    cols = ("rmp_id", "avg_rating", "avg_difficulty", "would_take_again_percent", "rmp_match", "rmp_evidence",
            "rmp_first_name", "rmp_last_name", "rmp_department", "rmp_school_id", "rmp_checked_at")
    row = sql(conn, f"SELECT {', '.join(cols)}, id FROM professors WHERE name = %s", (name,))[0]
    p = dict(zip(cols, row))
    p["reviews"] = sorted(r[0] for r in sql(conn, "SELECT course_code FROM reviews WHERE professor_id = %s", (row[-1],)))
    p["per_course"] = dict(sql(conn, "SELECT course_code, num_reviews FROM prof_course_ratings WHERE professor_id = %s",
                               (row[-1],)))
    return p


def engine_rating(conn, name, course):
    """scheduler/database.cpp's two queries, verbatim in substance: course-specific, then the ILIKE fallback."""
    row = sql(conn, """
        SELECT COALESCE(pcr.avg_quality,0), COALESCE(p.avg_rating,0) FROM professors p
        JOIN prof_course_ratings pcr ON p.id = pcr.professor_id
        WHERE lower(regexp_replace(p.name,'[^A-Za-z0-9]','','g')) = lower(regexp_replace(%s,'[^A-Za-z0-9]','','g'))
          AND lower(regexp_replace(pcr.course_code,'[^A-Za-z0-9]','','g')) = lower(regexp_replace(%s,'[^A-Za-z0-9]','','g'))
        ORDER BY pcr.num_reviews DESC LIMIT 1""", (name, course))
    if row:
        return ("course", float(row[0][0]))
    row = sql(conn, "SELECT avg_rating FROM professors WHERE name ILIKE %s LIMIT 1", (f"%{name}%",))
    return ("fallback", None if not row or row[0][0] is None else float(row[0][0]))


def test_the_gate_keeps_albertson_and_blanks_the_borrowed_ratings(pg, run):
    apply_003(pg)
    load_the_david_mess(pg)
    ethan_before = professor(pg, "Ethan Error")
    r = run(GATE_WORLD, [], NOW_TEACHING)(dry_run=False)
    assert r.code == 0

    alb = professor(pg, "David Albertson")
    assert alb["rmp_id"] == "T-ALB" and alb["rmp_match"] == "confirmed"
    assert (alb["rmp_first_name"], alb["rmp_last_name"], alb["rmp_department"]) == ("David", "Albertson", "Philosophy")
    assert float(alb["avg_rating"]) == pytest.approx(14 / 3)          # from the page's reviews, not the old 4.65
    assert float(alb["would_take_again_percent"]) == pytest.approx(200 / 3)
    assert alb["rmp_evidence"] == "name + USC main + course PHIL 317 (20271), +1 more"
    assert alb["reviews"] == ["ARLT100", "CORE102", "PHIL317"]       # the page's reviews replaced the old copies
    assert alb["per_course"] == {"CORE 102": 1, "PHIL 317": 1}        # courses he taught, keyed as USC writes them
    assert alb["rmp_checked_at"] is not None

    for name in ("David Arnay", "David Barnhart"):
        p = professor(pg, name)
        assert p["rmp_match"] == "rejected" and p["rmp_evidence"].startswith("no name matches")
        assert (p["rmp_id"], p["avg_rating"], p["would_take_again_percent"], p["rmp_school_id"]) == (None,) * 4
        assert (p["reviews"], p["per_course"]) == ([], {})

    erin = professor(pg, "Erin Exact")                                 # an exact name with 0 reviews
    assert (erin["rmp_match"], erin["rmp_evidence"]) == ("rejected", "name matches (Erin Exact, USC main), 0 reviews")
    assert (erin["rmp_id"], erin["avg_rating"], erin["reviews"]) == (None, None, [])

    nora = professor(pg, "Nora Nobody")
    assert (nora["rmp_match"], nora["rmp_id"], nora["reviews"], nora["per_course"]) == ("not_found", None, [], {})

    ethan = professor(pg, "Ethan Error")                               # a lookup error writes nothing
    assert ethan == ethan_before

    # What the engine reads now (scheduler/database.cpp): Albertson's own numbers; nothing for the other Davids.
    assert engine_rating(pg, "David Albertson", "PHIL 317") == ("course", 5.0)
    assert engine_rating(pg, "David Arnay", "MUJZ 141B") == ("fallback", None)
    assert engine_rating(pg, "David Barnhart", "ASTE 291") == ("fallback", None)

    counts = r.report["counts"]
    assert (counts["confirmed_main"], counts["rejected_name_differs"], counts["rejected_no_reviews"],
            counts["not_found"], counts["error"], counts["blanked"]) == (1, 2, 1, 1, 1, 4)
    assert sql(pg, "SELECT count(*) FROM professors")[0][0] == 6       # no row created, none deleted


def test_a_split_course_and_a_bare_number_get_course_ratings_the_engine_finds(pg, run):
    """Chris Roze's MUCO233 reviews rate MUCO 233A and 233B; Ben Meiselas's "324" reviews rate LAW 324."""
    apply_003(pg)
    for code, name in (("MUCO 233A", "Chris Roze"), ("MUCO 233B", "Chris Roze"), ("LAW 324", "Ben Meiselas")):
        (course_id,) = sql(pg, "INSERT INTO courses (code, semester) VALUES (%s, '20271') RETURNING id", (code,))[0]
        sql(pg, "INSERT INTO sections (course_id, section_number, type, instructors) VALUES (%s, %s, 'Lecture', %s)",
            (course_id, f"{course_id}0", [name]))
    world = {"search": {"Chris Roze": {MAIN_SCHOOL_ID: [hit("T-ROZE", "Chris", "Roze", n=2)]},
                        "Ben Meiselas": {MAIN_SCHOOL_ID: [hit("T-MEIS", "Ben", "Meiselas", n=2, department="Law")]}},
             "reviews": {"T-ROZE": [review("MUCO233", 4), review("MUCO233", 3, date="2024-01-01 00:00:00 +0000 UTC")],
                         "T-MEIS": [review("324", 5), review("324", 4, date="2024-01-01 00:00:00 +0000 UTC")]}}
    r = run(world, [], ["Chris Roze", "Ben Meiselas"])(dry_run=False)
    assert r.code == 0
    roze, meis = professor(pg, "Chris Roze"), professor(pg, "Ben Meiselas")
    assert roze["per_course"] == {"MUCO 233A": 2, "MUCO 233B": 2} and meis["per_course"] == {"LAW 324": 2}
    assert engine_rating(pg, "Chris Roze", "MUCO 233A") == ("course", 3.5)
    assert engine_rating(pg, "Ben Meiselas", "LAW 324") == ("course", 4.5)
    assert (r.report["counts"]["level_split"], r.report["counts"]["level_number"]) == (1, 1)


def test_subject_only_evidence_gives_the_overall_rating_and_no_course_rating(pg, run):
    """Peng Shi: reviews for DSO 570, teaches DSO 576. The engine falls back to his overall rating."""
    apply_003(pg)
    (course_id,) = sql(pg, "INSERT INTO courses (code, semester) VALUES ('DSO 576', '20271') RETURNING id")[0]
    sql(pg, "INSERT INTO sections (course_id, section_number, type, instructors) VALUES (%s, '1', 'Lecture', %s)",
        (course_id, ["Peng Shi"]))
    world = {"search": {"Peng Shi": {MAIN_SCHOOL_ID: [hit("T-PENG", "Peng", "Shi", n=1, department="Business")]}},
             "reviews": {"T-PENG": [review("DSO570", 4)]}}
    r = run(world, [], ["Peng Shi"])(dry_run=False)
    peng = professor(pg, "Peng Shi")
    assert (peng["rmp_match"], float(peng["avg_rating"]), peng["per_course"]) == ("confirmed", 4.0, {})
    assert peng["rmp_evidence"] == "name + USC main + subject DSO (overall rating only)"
    assert engine_rating(pg, "Peng Shi", "DSO 576") == ("fallback", 4.0)
    assert r.report["counts"]["level_subject"] == 1


def test_a_name_rmp_doesnt_confirm_gets_no_new_row(pg, run):
    apply_003(pg)
    run({"search": {"Newt Newcomer": {MAIN_SCHOOL_ID: [hit("T-N", "Newt", "Newcomer", n=0)]}}},
        [], ["Newt Newcomer"])(dry_run=False)
    assert sql(pg, "SELECT count(*) FROM professors")[0][0] == 0


def test_a_confirmed_page_that_stops_passing_loses_its_rating(pg, run, capsys):
    apply_003(pg)
    load_the_david_mess(pg)
    r = run(GATE_WORLD, [], ["David Albertson"])
    r(dry_run=False)
    assert professor(pg, "David Albertson")["rmp_match"] == "confirmed"
    later = {**GATE_WORLD, "reviews": {"T-ALB": [review("ARLT100")]}}  # no review for a course he taught any more
    (r.tmp / "world.json").write_text(json.dumps(later))
    r(dry_run=False)
    alb = professor(pg, "David Albertson")
    assert (alb["rmp_match"], alb["rmp_id"], alb["avg_rating"], alb["reviews"]) == ("rejected", None, None, [])
    assert r.report["counts"]["lost"] == 1
    assert "(lost confirmation)" in capsys.readouterr().out


def test_the_loader_refuses_to_run_before_migration_003(pg, run):
    load_the_david_mess(pg)
    r = run(GATE_WORLD, [], NOW_TEACHING)(dry_run=False)
    assert r.code == 1
    assert r.calls == []                                               # not one RMP request
    assert professor_without_gate_columns(pg, "David Arnay") == ("T-ALB", 4.65)


def professor_without_gate_columns(conn, name):
    rmp_id, rating = sql(conn, "SELECT rmp_id, avg_rating FROM professors WHERE name = %s", (name,))[0]
    return rmp_id, float(rating)


def test_migration_003_applies_twice_and_checks_the_status(pg):
    apply_003(pg)
    apply_003(pg)
    cols = {r[0] for r in sql(pg, "SELECT column_name FROM information_schema.columns WHERE table_name = 'professors'")}
    assert set(load_profs.GATE_COLUMNS) <= cols
    import psycopg2
    with pytest.raises(psycopg2.errors.CheckViolation):
        sql(pg, "INSERT INTO professors (name, rmp_match) VALUES ('X Y', 'maybe')")
