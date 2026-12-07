#!/bin/sh
# The answer's first characters written 0.5 s before the rest, so the marker {"schedules": arrives
# split across two chunks. Express never finds it and answers `error`; Java reads whole lines and
# answers `done` (D3).
echo $$ > "${0%/*}/engine.pid"  # where the suite checks that this process was stopped
echo 'Scoring schedules...'
printf '{"sched'
sleep 0.5
printf 'ules":[]}\n'
