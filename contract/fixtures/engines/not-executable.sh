#!/bin/sh
# Deliberately not executable (mode 644): the route must answer `error` when the engine
# can't be started (EACCES), not crash.
echo '{"schedules":[]}'
