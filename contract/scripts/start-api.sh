#!/usr/bin/env bash
# Starts the API under test in the background with only the contract's test settings, as production
# runs it (NODE_ENV=production, UTC), and waits until /api/test answers. Its output goes to
# $CONTRACT_TMP/api.log and its process id to $CONTRACT_TMP/api.pid. Used by run.sh.
#   API_KIND=express (the default) runs `node server/server.js`. Phase 1 adds java.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(dirname "$(dirname "$HERE")")"
. "$HERE/settings.sh"
: "${CONTRACT_TMP:?set CONTRACT_TMP (run.sh does)}"

API_KIND="${API_KIND:-express}"
case "$API_KIND" in
  express) API_CMD=(node "$ROOT/server/server.js") ;;
  *) echo "start-api.sh: unknown API_KIND '$API_KIND'" >&2; exit 2 ;;
esac

API_LOG="$CONTRACT_TMP/api.log"
: >"$API_LOG"

# Only these settings reach the API (env -i): the names production's docker-compose.yml passes.
env -i PATH="$PATH" HOME="$HOME" \
  NODE_ENV=production TZ=UTC PORT="$API_PORT" \
  USC_DB_HOST="$CONTRACT_DB_HOST" USC_DB_PORT="$CONTRACT_DB_PORT" USC_DB_NAME="$CONTRACT_DB_NAME" \
  USC_DB_USER="$CONTRACT_DB_ADMIN_USER" USC_DB_PASSWORD="$CONTRACT_DB_ADMIN_PASSWORD" \
  JWT_SECRET="$CONTRACT_JWT_SECRET" JWT_EXPIRES_IN=7d \
  ALLOWED_ORIGINS="$CONTRACT_ALLOWED_ORIGINS" SEMESTER="$CONTRACT_SEMESTER" \
  APP_URL="$CONTRACT_APP_URL" \
  SMTP_HOST=127.0.0.1 SMTP_PORT="$MAILPIT_SMTP_PORT" \
  SMTP_USER="$CONTRACT_SMTP_USER" SMTP_PASS="$CONTRACT_SMTP_PASS" \
  SCHEDULER_PATH="$CONTRACT_TMP/engine" GENERATION_TIMEOUT_MS="$CONTRACT_GENERATION_TIMEOUT_MS" \
  "${API_CMD[@]}" >>"$API_LOG" 2>&1 &
API_PID=$!
echo "$API_PID" >"$CONTRACT_TMP/api.pid"

for _ in $(seq 1 120); do
  if curl -fsS -o /dev/null "$API_URL/api/test" 2>/dev/null; then
    echo "start-api.sh: the $API_KIND API answers at $API_URL (log: $API_LOG)"
    exit 0
  fi
  if ! kill -0 "$API_PID" 2>/dev/null; then break; fi
  sleep 0.5
done
echo "start-api.sh: the $API_KIND API didn't answer; its log:" >&2
tail -n 50 "$API_LOG" >&2
kill "$API_PID" 2>/dev/null || true
exit 1
