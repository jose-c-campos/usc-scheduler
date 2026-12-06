"""The cleanse (database/cleanse_profs.py): blank every RMP rating the gate hasn't confirmed, against a real Postgres.

After a complete gated run, the rows the gate never visited (names not teaching in the active terms, and lookup
errors never confirmed before) still hold the old import's unchecked ratings. The cleanse blanks exactly those.
Needs TEST_POSTGRES_DSN (see pgtest.py).
"""
import re
from datetime import datetime, timedelta

import pytest

from app.tests.pgtest import apply_003, sql
from database import cleanse_profs

SINCE = datetime(2026, 12, 9, 21, 0)   # when the (pretend) gated run started, UTC
AFTER, BEFORE = SINCE + timedelta(hours=2), SINCE - timedelta(days=7)
CHECKED_NOW = [f"Prof Checked{i:02d}" for i in range(20)]  # teaching now, checked by this run


def teach(conn, name, code, semester):
    (course_id,) = sql(conn, "INSERT INTO courses (code, semester) VALUES (%s, %s) ON CONFLICT (code, semester) "
                             "DO UPDATE SET code = EXCLUDED.code RETURNING id", (code, semester))[0]
    sql(conn, "INSERT INTO sections (course_id, section_number, type, instructors) VALUES (%s, %s, 'Lecture', %s)",
        (course_id, f"{abs(hash(name)) % 100000}", [name]))


def professor(conn, name, status=None, checked_at=None, data=True):
    """A professors row; with data: an RMP id, ratings, 2 reviews and their per-course row."""
    values = ("T-" + name.split()[-1], 4.2, 3.1, 80.0) if data else (None, None, None, None)
    (pid,) = sql(conn, "INSERT INTO professors (name, rmp_id, avg_rating, avg_difficulty, would_take_again_percent, "
                       "rmp_match, rmp_checked_at) VALUES (%s, %s, %s, %s, %s, %s, %s) RETURNING id",
                 (name, *values, status, checked_at))[0]
    if data:
        for i in range(2):
            sql(conn, "INSERT INTO reviews (professor_id, course_code, quality_rating, difficulty_rating, review_text, "
                      "date) VALUES (%s, 'WRIT150', 4, 3, %s, %s)", (pid, f"review {i}", f"2025-0{i + 1}-01"))
        sql(conn, "INSERT INTO prof_course_ratings (professor_id, course_code, avg_quality, avg_difficulty, num_reviews) "
                  "VALUES (%s, 'WRIT150', 4, 3, 2)", (pid,))
    return pid


@pytest.fixture
def world(pg):
    """20 names teaching now and checked by the gate (19 confirmed, 1 rejected and blanked), plus:
    Old Oscar (taught only in Fall 2025, never checked, still rated), Erin Errored (teaching now, lookup error,
    never checked, still rated), Nate Norating (old, no data), Carl Earlier (old, confirmed by an earlier run)."""
    apply_003(pg)
    for i, name in enumerate(CHECKED_NOW):
        teach(pg, name, "WRIT 150", "20271")
        if i == 0:
            professor(pg, name, "rejected", AFTER, data=False)
        else:
            professor(pg, name, "confirmed", AFTER)
    teach(pg, "Erin Errored", "HIST 100", "20263")
    professor(pg, "Erin Errored")
    for name in ("Old Oscar", "Nate Norating", "Carl Earlier"):
        teach(pg, name, "CORE 102", "20253")
    professor(pg, "Old Oscar")
    professor(pg, "Nate Norating", data=False)
    professor(pg, "Carl Earlier", "confirmed", BEFORE)
    return pg


def snapshot(conn):
    return (sql(conn, "SELECT name, rmp_id, avg_rating, rmp_match, rmp_evidence FROM professors ORDER BY name"),
            sql(conn, "SELECT count(*) FROM reviews"), sql(conn, "SELECT count(*) FROM prof_course_ratings"))


def run(capsys, *args):
    code = cleanse_profs.main(["--since", SINCE.isoformat(), "--terms", "20263,20271", *args])
    return code, capsys.readouterr().out


def row(conn, name):
    return sql(conn, "SELECT rmp_id, avg_rating, rmp_match, rmp_evidence, "
                     "(SELECT count(*) FROM reviews r WHERE r.professor_id = p.id), "
                     "(SELECT count(*) FROM prof_course_ratings x WHERE x.professor_id = p.id) "
                     "FROM professors p WHERE name = %s", (name,))[0]


def test_a_dry_run_writes_nothing_and_says_what_it_would_blank(world, capsys):
    before = snapshot(world)
    code, out = run(capsys)
    assert code == 0
    assert snapshot(world) == before
    assert "with a row: 21; checked by the gate since 2026-12-09 21:00:00: 20 (95.2%)" in out
    assert "Rows holding RMP data the gate hasn't confirmed: 2 (2 with a rating, 4 reviews, 2 per-course rows)" in out
    assert "not teaching in 20263, 20271: 1" in out and "teaching now, but not confirmed by the gate" in out
    assert "e.g. Erin Errored" in out and "e.g. Old Oscar" in out
    assert "Dry run: nothing written" in out


def test_apply_blanks_exactly_the_rows_the_gate_never_confirmed(world, capsys):
    confirmed_before = sql(world, "SELECT name, avg_rating FROM professors WHERE rmp_match = 'confirmed' ORDER BY name")
    code, out = run(capsys, "--apply")
    assert code == 0, out
    oscar, erin = row(world, "Old Oscar"), row(world, "Erin Errored")
    assert oscar[:3] == (None, None, "cleansed") and oscar[4:] == (0, 0)
    assert oscar[3] == "blanked by the cleanse: not teaching in 20263, 20271, so never checked by the gate"
    assert erin[:3] == (None, None, "cleansed") and erin[4:] == (0, 0) and "lookup error" in erin[3]
    assert row(world, "Nate Norating")[2] is None                     # held nothing: left alone
    assert sql(world, "SELECT name, avg_rating FROM professors WHERE rmp_match = 'confirmed' ORDER BY name") \
        == confirmed_before                                            # confirmed rows, old or new, untouched
    assert row(world, "Carl Earlier")[4:] == (2, 1)
    assert sql(world, cleanse_profs.INVARIANT_SQL)[0] == (0, 0, 0)    # §8 V4
    assert "Blanked 2 rows (1 not teaching now, 1 teaching now)" in out


def test_the_dry_run_counts_what_apply_blanks(world, capsys):
    _code, dry = run(capsys)
    _code, applied = run(capsys, "--apply")
    would = int(re.search(r"hasn't confirmed: (\d+)", dry).group(1))
    did = int(re.search(r"Blanked (\d+) rows", applied).group(1))
    assert would == did == 2


def test_the_guard_refuses_without_a_complete_gated_run(world, capsys):
    before = snapshot(world)
    code = cleanse_profs.main(["--since", (AFTER + timedelta(hours=1)).isoformat(), "--terms", "20263,20271", "--apply"])
    out = capsys.readouterr().out
    assert code == 1 and "Refusing to apply" in out
    assert snapshot(world) == before


def test_the_guard_counts_names_teaching_now_with_a_row(world, capsys):
    """One more unchecked name teaching now drops the share to 20 of 22, under 95%."""
    teach(world, "Una Unchecked", "WRIT 150", "20271")
    professor(world, "Una Unchecked")
    code, out = run(capsys, "--apply")
    assert code == 1 and "90.9%" in out


def test_it_refuses_before_migration_003(pg, capsys):
    code, out = run(capsys, "--apply")
    assert code == 1 and "missing rmp_first_name" in out


def test_terms_come_from_active_semesters(monkeypatch):
    monkeypatch.setenv("ACTIVE_SEMESTERS", "20263, 20271")
    assert cleanse_profs.parse_args(["--since", "2026-12-09"]).terms == ["20263", "20271"]
    monkeypatch.delenv("ACTIVE_SEMESTERS")
    with pytest.raises(SystemExit):
        cleanse_profs.parse_args(["--since", "2026-12-09"])
    with pytest.raises(SystemExit):
        cleanse_profs.parse_args(["--terms", "20271"])               # --since is required
