"""Blank every RMP rating the gate hasn't confirmed: the cleanse, step 2 of the RMP fix (RMP_FIX_HANDOFF.md §4).

The gated weekly run (load_profs.py) re-checks every name teaching in the active terms. The rows it never
visits keep whatever the old, unchecked import gave them: mostly names not teaching now, plus any name whose
lookup errored and was never confirmed before. This blanks them the way the gate blanks a rejected name
(load_profs.blank_rows): RMP fields and ratings NULL, reviews and per-course rows deleted, status `cleansed`.

    python database/cleanse_profs.py --since 2026-12-09T21:00:00          # dry run (default): read-only
    python database/cleanse_profs.py --since 2026-12-09T21:00:00 --apply  # one transaction

--since is when the gated run started (UTC, as the box keeps time). The guard: it refuses to apply unless the
gate checked at least 95% of the names teaching now (that have a row) since then, i.e. a complete gated run
happened. --terms defaults to ACTIVE_SEMESTERS. After --apply, every rating, review and per-course rating in
the database belongs to a confirmed row; it checks that before committing.
"""
import argparse
import os
import re
import sys
from datetime import datetime

try:  # run as a script: this file's folder is on sys.path
    import load_profs
except ImportError:  # imported as database.cleanse_profs (the tests)
    from database import load_profs

GUARD = 0.95
NOW_NAMES_SQL = """
    SELECT DISTINCT btrim(i) FROM sections s JOIN courses c ON c.id = s.course_id, unnest(s.instructors) i
    WHERE c.semester = ANY(%s) AND btrim(i) <> ''
"""
HOLDS_RMP_DATA = """(
    p.rmp_id IS NOT NULL OR p.rmp_school_id IS NOT NULL OR p.rmp_school_name IS NOT NULL
    OR p.avg_rating IS NOT NULL OR p.avg_difficulty IS NOT NULL OR p.would_take_again_percent IS NOT NULL
    OR p.rmp_first_name IS NOT NULL OR p.rmp_last_name IS NOT NULL OR p.rmp_department IS NOT NULL
    OR EXISTS (SELECT 1 FROM reviews r WHERE r.professor_id = p.id)
    OR EXISTS (SELECT 1 FROM prof_course_ratings x WHERE x.professor_id = p.id))"""
TARGETS_SQL = f"""
    SELECT p.id, p.name, p.avg_rating, p.rmp_school_name, p.rmp_match,
           (SELECT count(*) FROM reviews r WHERE r.professor_id = p.id),
           (SELECT count(*) FROM prof_course_ratings x WHERE x.professor_id = p.id)
    FROM professors p
    WHERE p.rmp_match IS DISTINCT FROM 'confirmed' AND {HOLDS_RMP_DATA}
    ORDER BY p.name
"""
INVARIANT_SQL = f"""
    SELECT (SELECT count(*) FROM professors p WHERE p.rmp_match IS DISTINCT FROM 'confirmed' AND {HOLDS_RMP_DATA}),
           (SELECT count(*) FROM reviews r JOIN professors p ON p.id = r.professor_id
             WHERE p.rmp_match IS DISTINCT FROM 'confirmed'),
           (SELECT count(*) FROM prof_course_ratings x JOIN professors p ON p.id = x.professor_id
             WHERE p.rmp_match IS DISTINCT FROM 'confirmed')
"""


def parse_terms(value: str) -> list[str]:
    terms = [t.strip() for t in (value or "").split(",") if t.strip()]
    bad = [t for t in terms if not re.fullmatch(r"\d{5}", t)]
    if not terms or bad:
        raise ValueError(f"terms must be 5-digit codes like 20263,20271 (got {value!r})")
    return terms


def parse_args(argv=None):
    ap = argparse.ArgumentParser(description="Blank every RMP rating the gate hasn't confirmed (dry run by default).")
    ap.add_argument("--since", required=True, type=datetime.fromisoformat,
                    help="when the complete gated run started, UTC (e.g. 2026-12-09T21:00:00)")
    ap.add_argument("--terms", default=os.environ.get("ACTIVE_SEMESTERS"),
                    help="the terms whose instructors count as teaching now (default: ACTIVE_SEMESTERS)")
    ap.add_argument("--apply", action="store_true", help="blank the rows (one transaction); without it, read only")
    args = ap.parse_args(argv)
    try:
        args.terms = parse_terms(args.terms)
    except ValueError as e:
        ap.error(str(e))
    return args


def guard_counts(cur, now_names: list[str], since) -> tuple[int, int]:
    """(names teaching now with a row, of which checked by the gate since `since`)."""
    cur.execute("SELECT count(*), count(*) FILTER (WHERE rmp_checked_at >= %s) FROM professors WHERE name = ANY(%s)",
                (since, now_names))
    return cur.fetchone()


def main(argv=None, connect=None) -> int:
    args = parse_args(argv)
    conn = (connect or load_profs.get_db_conn)()
    conn.set_session(readonly=not args.apply)  # a dry run can't write, even by mistake
    cur = conn.cursor()
    try:
        missing = load_profs.missing_gate_columns(cur)
        if missing:
            print(f"✖ professors is missing {', '.join(missing)}: apply migration 003 and run the gate first.")
            return 1
        cur.execute(NOW_NAMES_SQL, (args.terms,))
        now_names = [r[0] for r in cur.fetchall()]
        with_row, checked = guard_counts(cur, now_names, args.since)
        share = checked / with_row if with_row else 0.0
        print(f"Names teaching in {', '.join(args.terms)}: {len(now_names)}; with a row: {with_row}; "
              f"checked by the gate since {args.since.isoformat(sep=' ')}: {checked} ({share:.1%})")

        cur.execute(TARGETS_SQL)
        targets = cur.fetchall()
        now_set = set(now_names)
        not_teaching = [t for t in targets if t[1] not in now_set]
        teaching = [t for t in targets if t[1] in now_set]
        print(f"Rows holding RMP data the gate hasn't confirmed: {len(targets)} "
              f"({sum(1 for t in targets if t[2] is not None)} with a rating, {sum(t[5] for t in targets)} reviews, "
              f"{sum(t[6] for t in targets)} per-course rows)")
        print(f"  not teaching in {', '.join(args.terms)}: {len(not_teaching)}")
        print(f"  teaching now, but not confirmed by the gate (e.g. a lookup error): {len(teaching)}")
        for t in targets[:10]:
            rating = "no rating" if t[2] is None else f"rating {float(t[2]):.2f}"
            print(f"    e.g. {t[1]}: {rating}, {t[3] or 'no school'}, status {t[4] or 'never checked'}, "
                  f"{t[5]} reviews, {t[6]} per-course rows")

        if not args.apply:
            print("Dry run: nothing written. Add --apply to blank these rows.")
            return 0
        if share < GUARD:
            print(f"✖ Refusing to apply: the gate checked {share:.1%} of the names teaching now since "
                  f"{args.since.isoformat(sep=' ')}, under {GUARD:.0%}. Run the gated `profs` first, or fix --since.")
            return 1
        terms = ", ".join(args.terms)
        load_profs.blank_rows(cur, [t[0] for t in not_teaching], "cleansed",
                              f"blanked by the cleanse: not teaching in {terms}, so never checked by the gate", None)
        load_profs.blank_rows(cur, [t[0] for t in teaching], "cleansed",
                              "blanked by the cleanse: teaching now, but the gated run didn't check it "
                              "(lookup error); next week's run will", None)
        cur.execute(INVARIANT_SQL)
        left = cur.fetchone()
        if any(left):
            conn.rollback()
            print(f"✖ Rolled back: unconfirmed data still held (rows, reviews, per-course rows) = {left}")
            return 1
        conn.commit()
        print(f"✅ Blanked {len(targets)} rows ({len(not_teaching)} not teaching now, {len(teaching)} teaching now). "
              "Every rating, review and per-course rating now belongs to a confirmed row.")
        return 0
    finally:
        conn.rollback()  # no-op after a commit; ends a dry run's read-only transaction
        cur.close()
        conn.close()


if __name__ == "__main__":
    sys.exit(main())
