#!/bin/sh
# The answer starts in the middle of a line: the text before the marker is a line of its own.
echo $$ > "${0%/*}/engine.pid"  # where the suite checks that this process was stopped
printf 'Diversifying schedules to ensure variety...{"schedules":[]}\n'
