#!/bin/sh
# A fake engine that prints a whole answer, then dies by a signal: the route trusts an
# answer only from an engine that exited normally (exit code 0).
echo 'Scoring schedules...'
echo '{"schedules":[]}'
kill -KILL $$
