# The contract run's settings, shared by the API it starts and the suite (sourced by run.sh).
# Test values only: nothing here is real, and the run refuses any host but this machine.
# Ports default to run-local.sh's containers; CI sets its service ports instead.

: "${CONTRACT_DB_HOST:=127.0.0.1}"
: "${CONTRACT_DB_PORT:=55450}"
: "${CONTRACT_DB_ADMIN_USER:=ci_user}"
: "${CONTRACT_DB_ADMIN_PASSWORD:=ci_password}"
: "${CONTRACT_DB_NAME:=usc_contract}"
: "${MAILPIT_SMTP_PORT:=51025}"
: "${MAILPIT_HTTP_PORT:=58025}"
: "${API_PORT:=3301}"
export CONTRACT_DB_HOST CONTRACT_DB_PORT CONTRACT_DB_ADMIN_USER CONTRACT_DB_ADMIN_PASSWORD CONTRACT_DB_NAME \
  MAILPIT_SMTP_PORT MAILPIT_HTTP_PORT API_PORT

# What the API runs with, as production does (NODE_ENV=production): the term the test catalog
# is in, a long-enough fake secret (the Java API's HS256 decoder needs 32 bytes or more), two
# allowed origins with a space to trim, a site address with a trailing slash to drop, and a
# short time limit for searches so the slow fakes end quickly.
export CONTRACT_SEMESTER=20271
export CONTRACT_JWT_SECRET='contract-test-jwt-secret-contract-test-jwt-secret'
export CONTRACT_ALLOWED_ORIGINS='https://contract.example, https://www.contract.example'
export CONTRACT_APP_URL='http://contract.example/'
export CONTRACT_GENERATION_TIMEOUT_MS=3000
export CONTRACT_SMTP_USER='contract'
export CONTRACT_SMTP_PASS='contract-smtp-password'

export CONTRACT_DB_URL="postgresql://${CONTRACT_DB_ADMIN_USER}:${CONTRACT_DB_ADMIN_PASSWORD}@${CONTRACT_DB_HOST}:${CONTRACT_DB_PORT}/${CONTRACT_DB_NAME}"
export MAILPIT_URL="http://127.0.0.1:${MAILPIT_HTTP_PORT}"
export API_URL="http://127.0.0.1:${API_PORT}"
