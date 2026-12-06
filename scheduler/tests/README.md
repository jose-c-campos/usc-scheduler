# Engine tests

Three layers, all run by the `engine-tests` CI job on every pull request:

| Layer | What it proves | Where |
|---|---|---|
| Unit tests (GoogleTest, no DB) | One course's options (`build_bundles`), the clash rule (`sections_conflict`), professor points, the days-off score, repeatable rankings (ties), the guard rails, time parsing and day bits. Plus one CTest on the binary itself: a `--json` search with no courses returns no schedules | `unit/`, `CMakeLists.txt` |
| Golden bundles | For 16 real courses, the exact options (lecture + discussion/lab/quiz combinations) the engine offers, with "exclude full sections" on and off | `golden/bundles.json` |
| Output contract | Real `--json` multi-course searches: the JSON parses, at most 10 schedules, scores descending, no clashes (rechecked from the JSON), every option in the golden set, clean names and days, the three log lines the frontend parses, the same answer twice, **no made-up ratings** (since 2026-12-06: a section's `ratings` are `null` or real values, never 0 for "none"; TBA sections `null`). **The ranking (since 2026-12-06):** a search with `expect_first` names sections the first schedule must contain, one search per Preferences input | `golden/contract.json` |

`run_golden.py` runs the last two against a database loaded with the fixture.

## The fixture

`fixtures/spring2027.sql` is a frozen copy of 16 Spring 2027 courses (187 sections) as of 2026-12-04:
- **Real:** section numbers, types, link letters (`bundle_key`), days, times and seats, from USC's public schedule of classes.
- **Not real:** instructor names are placeholders ("Instructor 01" …), and every rating is invented. The same person keeps the same placeholder, so co-teaching and TBA sections keep their structure.

| Why it's there | Courses |
|---|---|
| Reported by students | BUAD 307, CORE 103, AME 308, BUAD 311, CHEM 105A |
| Sticky vs shared discussions and quizzes | CHEM 105A (sticky), TAC 115 and CSCI 170 (shared), CSCI 457 (two sticky groups) |
| Lectures the old single-parent link hid (fixed by link letters) | ACCT 371, PHYS 135A |
| Link-letter controls | COLT 102 (orphan letter), CE 108, EE 510, MATH 511A |
| Labs that overlap their own lecture | BISC 220 |
| A combined format that still needs a quiz and a lab | CHEM 115B |

**`fixtures/ratings_edge_cases.sql`** (since 2026-12-06, loaded after it): one invented course, TEST 400, whose unrated "Instructor 40" is a substring of a rated "Instructor 400". It pins the exact-name rule for ratings (contract search `exact-name-fallback`).

## Known bugs

Entries that today's engine gets wrong carry a `known_bug` marker (legend: `bugs` in `golden/bundles.json` and `golden/contract.json`).
- **Known failures** are reported, not failed.
- **A marked entry that passes fails the run** ("unexpected pass"), so each marker comes off in the change that fixes its bug.
- **Exception:** markers whose bug is `"strict": false`. Those depend on timing or on the build, so they may pass or fail.

## Ranking checks (`expect_first`)

Each Preferences input has a search whose best schedule must change when the input works: `days-off-site-names`, `evening`, `shorter`, `longer`, `several-prefs` and `co-taught-rank` (the pre-Spring Boot sprint, `claude/SPRINT_HANDOFF.md` §8.3).
- **Every expectation is worked out by hand** from the fixture's invented ratings, in the search's `why`: professor points = 2 × (overall + course rating or overall + would-take-again ÷ 20 + 5 − difficulty), averaged over the schedule's rated sections. Ties go to the lower section numbers, so the first schedule is repeatable.
- **Before changing a weight or a formula,** recompute the affected searches by hand. If one no longer holds, that's a question for the user, not a new expectation.
- Until its fix lands, each search's `expect_first` carries the marker of the phase that fixes it (Phase 1A: days off, time of day; Phase 1B: class length, the score cap; Phase 1C: co-taught ratings, `bug3`).

## Running it locally

Use throwaway databases only, never production.

```bash
docker run -d --name engine-pg -e POSTGRES_PASSWORD=test -e POSTGRES_DB=usc_sched \
  -p 127.0.0.1:55432:5432 postgres:16
PGPASSWORD=test psql -h localhost -p 55432 -U postgres -d usc_sched -v ON_ERROR_STOP=1 \
  -f server/database/migrations/002_scheduling_schema.sql -f scheduler/tests/fixtures/spring2027.sql \
  -f scheduler/tests/fixtures/ratings_edge_cases.sql

cmake -S scheduler -B scheduler/build-test -DCMAKE_BUILD_TYPE=Debug -DENGINE_SANITIZE=ON
cmake --build scheduler/build-test -j
ctest --test-dir scheduler/build-test --output-on-failure

USC_DB_HOST=localhost USC_DB_PORT=55432 USC_DB_NAME=usc_sched USC_DB_USER=postgres USC_DB_PASSWORD=test \
  python3 scheduler/tests/run_golden.py --binary scheduler/build-test/scheduler --semester 20271
```

**On macOS:**
- Add `-DPostgreSQL_ROOT="$(brew --prefix libpq)"`.
- For `ENGINE_SANITIZE=ON`, also add `-DCMAKE_CXX_COMPILER="$(brew --prefix llvm)/bin/clang++"`. Apple clang 17's AddressSanitizer hangs before `main()` on macOS 26.

**Full-term diff** (each change to the pairing rules): every course's options before and after, on a second throwaway database loaded with a whole term's catalog (`ingestion/database/load_courses.py --json-file`):
```bash
python3 scheduler/tests/full_term_diff.py dump --binary OLD --semester 20271 --out before.json
python3 scheduler/tests/full_term_diff.py dump --binary NEW --semester 20271 --out after.json
python3 scheduler/tests/full_term_diff.py diff before.json after.json --expect "BUAD 307,CORE 103"
```
`--expect` fails the run if any other course changes, or if a listed one doesn't.

**See a course's options directly:**
```bash
scheduler/build-test/scheduler --dump-bundles --semester 20271 --class-spots "AME 308" \
  --preferences "no-preference|none|no-preference|0|0|1"   # last field: exclude full sections
```
- The engine's progress lines go to stderr, one per course, e.g.
  `[Bundles] AME 308: 2 options from 3 lectures (1 full)`. The line names any lecture left
  with no option and why: `no option for 17218 (no Quiz)` (nothing of a needed type pairs
  with it), or `(every combination clashes)`.
- On production, the same command answers "why isn't section X offered?".

**See how each schedule was scored:** add `--verbose` to a normal search. It prints every schedule's score breakdown, so keep the search small. The API never passes it: every line the engine prints reaches the student's browser.
