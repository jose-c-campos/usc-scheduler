#!/usr/bin/env bash
# Runs the contract suite against one API (claude/SPRING_BOOT_HANDOFF.md §4.2):
#   1. recreates the contract database (schema + test catalog);
#   2. starts the API (start-api.sh) as production runs it, its engine at $CONTRACT_TMP/engine (the
#      suite points that link at one fake engine at a time) and its log in $CONTRACT_TMP/api.log;
#   3. runs the suite, then stops the API.
# Needs Postgres 16 and Mailpit at the ports in settings.sh (run-local.sh starts both; CI has them as
# services) and `npm ci` in server/ and contract/. Arguments go to Jest (e.g. a test file's name).
#   API_KIND=express (the default). Phase 1 adds java.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
CONTRACT="$(dirname "$HERE")"
. "$HERE/settings.sh"

export API_KIND="${API_KIND:-express}"
export CONTRACT_TMP="${CONTRACT_TMP:-$(mktemp -d "${TMPDIR:-/tmp}/usc-contract.XXXXXX")}"
export API_LOG="$CONTRACT_TMP/api.log"
mkdir -p "$CONTRACT_TMP"

node "$HERE/load-db.js"
trap 'kill "$(cat "$CONTRACT_TMP/api.pid" 2>/dev/null)" 2>/dev/null || true' EXIT
"$HERE/start-api.sh"

cd "$CONTRACT"
npm test -- --json --outputFile="$CONTRACT_TMP/results.json" "$@"
# A whole run (no filter): allowed-differences.json must list exactly the [Dn] tests.
if [ "$#" -eq 0 ]; then node "$HERE/check-differences.js" "$CONTRACT_TMP/results.json"; fi
