#!/bin/sh
# A fake engine whose database is down, as the real one reports it: libpq's message on stderr
# (scheduler/database.cpp; it names the database host and user), then main.cpp's {"error": ...} line
# and exit code 1. Express sends both lines to the browser as `log`; Java sends neither (D1).
echo $$ > "${0%/*}/engine.pid"  # where the suite checks that this process was stopped
echo 'Generating all valid schedules from 1 spots...'
echo 'Connection to database failed: connection to server at "db.example" port 5432 failed: FATAL:  password authentication failed for user "contract_user"' >&2
echo '{"error":"Failed to get sections"}'
exit 1
