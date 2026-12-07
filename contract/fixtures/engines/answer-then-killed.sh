#!/bin/sh
# A fake engine that prints a whole answer, then dies by a signal: the route trusts an
# answer only from an engine that exited normally (exit code 0).
echo $$ > "${0%/*}/engine.pid"  # where the suite checks that this process was stopped
echo 'Scoring schedules...'
echo '{"schedules":[]}'
kill -KILL $$
