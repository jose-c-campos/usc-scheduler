#!/usr/bin/env python3
"""Full-term diff: every course's options before and after an engine change.

  dump  Run `scheduler --dump-bundles` over every course of a term, with
        exclude-full on and off, and save all options as one JSON file.
  diff  Compare two dumps and list each course whose options changed.
        --expect limits which courses may change; anything else fails the run.

Run it against a local, throwaway database loaded with a full catalog
(load_courses.py --json-file), never production. Connection: the USC_DB_*
variables, as for the engine.

  python3 scheduler/tests/full_term_diff.py dump --binary OLD --semester 20271 --out before.json
  python3 scheduler/tests/full_term_diff.py dump --binary NEW --semester 20271 --out after.json
  python3 scheduler/tests/full_term_diff.py diff before.json after.json --expect "BUAD 307,CORE 103"
"""
import argparse
import json
import os
import re
import subprocess
import sys
import time

BATCH = 400  # courses per engine run


def course_codes(semester):
    if not re.fullmatch(r"\d{5}", semester):
        sys.exit(f"semester must be a 5-digit USC term code, got {semester!r}")
    env = dict(os.environ, PGHOST=os.environ.get("USC_DB_HOST", "localhost"),
               PGPORT=os.environ.get("USC_DB_PORT", "5432"),
               PGDATABASE=os.environ.get("USC_DB_NAME", "usc_sched"),
               PGUSER=os.environ.get("USC_DB_USER", ""),
               PGPASSWORD=os.environ.get("USC_DB_PASSWORD", ""))
    out = subprocess.run(["psql", "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c",
                          f"SELECT code FROM courses WHERE semester = '{semester}' ORDER BY code"],
                         env=env, capture_output=True, text=True, check=True).stdout
    return [c for c in out.splitlines() if c]


def dump(args):
    codes = course_codes(args.semester)
    if not codes:
        sys.exit(f"no courses for semester {args.semester} in this database")
    result = {"semester": args.semester, "binary": os.path.abspath(args.binary), "courses": {}}
    started = time.time()
    for exclude_full in (True, False):
        key = "on" if exclude_full else "off"
        prefs = f"no-preference|none|no-preference|0|0|{1 if exclude_full else 0}"
        for i in range(0, len(codes), BATCH):
            batch = codes[i:i + BATCH]
            p = subprocess.run([args.binary, "--dump-bundles", "--semester", args.semester,
                                "--class-spots", "|".join(batch), "--preferences", prefs],
                               capture_output=True, text=True, errors="replace")
            if p.returncode != 0:
                sys.exit(f"engine failed (exit {p.returncode}) on courses {batch[0]}..{batch[-1]}: "
                         f"{p.stdout[-300:]} {p.stderr[-300:]}")
            for c in json.loads(p.stdout)["courses"]:
                entry = result["courses"].setdefault(c["code"], {"sections": c["sections_in_db"]})
                entry[key] = sorted(sorted(o) for o in c["options"])
    with open(args.out, "w") as f:
        json.dump(result, f, separators=(",", ":"), sort_keys=True)
    n_opts = {k: sum(len(c[k]) for c in result["courses"].values()) for k in ("on", "off")}
    print(f"{len(codes)} courses, options on {n_opts['on']}, off {n_opts['off']}, "
          f"{time.time() - started:.1f}s -> {args.out}")


def diff(args):
    with open(args.before) as f:
        a = json.load(f)["courses"]
    with open(args.after) as f:
        b = json.load(f)["courses"]
    changed = []
    for code in sorted(set(a) | set(b)):
        ca, cb = a.get(code), b.get(code)
        if ca is None or cb is None:
            changed.append((code, "only in " + ("after" if ca is None else "before")))
            continue
        parts = []
        for key in ("on", "off"):
            sa, sb = {tuple(o) for o in ca[key]}, {tuple(o) for o in cb[key]}
            if sa != sb:
                gained, lost = sorted(sb - sa), sorted(sa - sb)
                parts.append(f"{key}: {len(sa)} -> {len(sb)} (+{len(gained)} -{len(lost)}"
                             + (f", e.g. +{'/'.join(gained[0])}" if gained else "")
                             + (f", e.g. -{'/'.join(lost[0])}" if lost else "") + ")")
        if parts:
            changed.append((code, "; ".join(parts)))
    for code, what in changed:
        print(f"  {code:<10} {what}")
    print(f"{len(changed)} of {len(set(a) | set(b))} courses changed")
    if args.expect is not None:
        expected = {c.strip() for c in args.expect.split(",") if c.strip()}
        got = {c for c, _ in changed}
        surprise, missing = sorted(got - expected), sorted(expected - got)
        if surprise:
            print(f"UNEXPECTED changes: {', '.join(surprise)}")
        if missing:
            print(f"expected changes that didn't happen: {', '.join(missing)}")
        if surprise or missing:
            sys.exit(1)
        print("only the expected courses changed")


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    d = sub.add_parser("dump")
    d.add_argument("--binary", required=True)
    d.add_argument("--semester", required=True)
    d.add_argument("--out", required=True)
    f = sub.add_parser("diff")
    f.add_argument("before")
    f.add_argument("after")
    f.add_argument("--expect", help="comma-separated course codes that may (and must) change")
    args = ap.parse_args()
    dump(args) if args.cmd == "dump" else diff(args)


if __name__ == "__main__":
    main()
