#!/bin/sh
# A fake engine that fails the way the real one does (scheduler/main.cpp's catch blocks): an
# {"error": ...} line on stdout and exit code 1. Before 2026-12-06 the route answered `done`
# with {}, and the page went blank.
echo $$ > "${0%/*}/engine.pid"  # where the suite checks that this process was stopped
echo 'Generating all valid schedules from 1 spots...'
echo '{"error":"Failed to get sections"}'
exit 1
