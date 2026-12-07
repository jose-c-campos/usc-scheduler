#!/usr/bin/env bash
# The contract suite on this machine: starts (or reuses) two throwaway containers, a Postgres 16 and a
# Mailpit that catches the password-reset email, then runs run.sh against them. Arguments go to Jest.
#   contract/scripts/run-local.sh                 # the whole suite against Express
#   contract/scripts/run-local.sh generate        # only tests/generate.test.js
# Remove the containers afterwards with: docker rm -f usc-contract-pg usc-contract-mailpit
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
. "$HERE/settings.sh"

start() {  # name, then docker run arguments
  local name="$1"; shift
  if [ -z "$(docker ps -q -f "name=^${name}$")" ]; then
    docker rm -f "$name" >/dev/null 2>&1 || true
    docker run -d --name "$name" "$@" >/dev/null
  fi
}

start usc-contract-pg -p "127.0.0.1:${CONTRACT_DB_PORT}:5432" \
  -e POSTGRES_DB=usc_sched_test -e POSTGRES_USER="$CONTRACT_DB_ADMIN_USER" \
  -e POSTGRES_PASSWORD="$CONTRACT_DB_ADMIN_PASSWORD" postgres:16
start usc-contract-mailpit -p "127.0.0.1:${MAILPIT_SMTP_PORT}:1025" -p "127.0.0.1:${MAILPIT_HTTP_PORT}:8025" \
  -e MP_SMTP_AUTH_ACCEPT_ANY=1 -e MP_SMTP_AUTH_ALLOW_INSECURE=1 axllent/mailpit:v1.34.1

for _ in $(seq 1 60); do
  docker exec usc-contract-pg pg_isready -q -U "$CONTRACT_DB_ADMIN_USER" && break
  sleep 1
done

exec "$HERE/run.sh" "$@"
