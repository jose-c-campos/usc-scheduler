#!/bin/sh
# A line after the answer: the answer runs from the marker to the last "]}", so it still counts.
echo $$ > "${0%/*}/engine.pid"  # where the suite checks that this process was stopped
echo '{"schedules":[]}'
echo 'Done.'
