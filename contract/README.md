# The API contract

What the Express API answers today, written as tests that run against any API's URL. The Java
(Spring Boot) rewrite must pass the same suite before any route moves to it, except where
`allowed-differences.json` lists a deliberate, approved difference.

## Run it

```bash
contract/scripts/run-local.sh             # the whole suite against Express (about 20 s)
contract/scripts/run-local.sh generate    # one file: tests/generate.test.js
docker rm -f usc-contract-pg usc-contract-mailpit   # afterwards, if you like
```

`run-local.sh` starts two throwaway containers (Postgres 16 and Mailpit, which catches the
password-reset email), then `run.sh`:

1. recreates the `usc_contract` database: the migrations plus the engine's test catalog
   (`scheduler/tests/fixtures/`);
2. starts the API as production runs it (`NODE_ENV=production`, UTC), with only the test settings
   in `scripts/settings.sh`;
3. runs Jest one file at a time, then `scripts/check-differences.js`.

CI's `contract-tests` job runs the same `run.sh`, with Postgres and Mailpit as services. Every
address must be this machine (`lib/env.js`): the suite writes to its database and renames tables
there to make queries fail, so it can't be aimed at the live site.

## How it works

- **Requests** go over HTTP to `API_URL` (supertest, or Node's `http` where the bytes matter).
- **Generate Schedules** runs fake engines (`fixtures/engines/`). The API's `SCHEDULER_PATH` is a
  link that `lib/engine.js` points at one fake before each search; no link is "the engine is
  missing". Each fake writes its process id next to the link, so a test can check from outside
  the API that the engine was stopped.
- **The stream** is parsed the way a browser's EventSource reads it (`lib/sse.js`).
- **Email**: the reset link is read from Mailpit's API (`lib/mailpit.js`).
- **The log**: `tests/logHygiene.test.js` runs last and checks that no token, reset link,
  password or schedule name any test used reached the API's log.
- **Snapshots** (`tests/__snapshots__/`) hold Express's answer for every test-catalog course's
  sections. Jest runs with `--ci`, so a missing snapshot fails instead of being written.

## Names starting `[Dn]`

They pin what Express does where the Java API deliberately answers differently (D1–D8, approved
2026-12-07): for example D1, the stream sends the browser only the page's three progress lines.
Each is listed under its D-number in `allowed-differences.json`, and `check-differences.js` fails
the run if the two disagree. Every other test must pass on both APIs.
