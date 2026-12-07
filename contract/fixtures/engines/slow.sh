#!/bin/sh
# A fake engine that never finishes (it would take 30 s). exec keeps the process id the
# route started, so the test can check that process was stopped.
echo $$ > "${0%/*}/engine.pid"  # where the suite checks that this process was stopped
echo 'Generating all valid schedules from 1 spots...'
exec sleep 30
