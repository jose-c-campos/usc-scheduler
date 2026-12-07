#!/bin/sh
# Windows line endings: the carriage returns are dropped from every line.
echo $$ > "${0%/*}/engine.pid"  # where the suite checks that this process was stopped
printf 'Scoring schedules...\r\n'
printf 'Total scoring time: 17ms for 48 schedules (0.354167ms per schedule)\r\n'
printf '{"schedules":[]}\r\n'
