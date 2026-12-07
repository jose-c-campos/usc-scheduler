#!/bin/sh
# A line after the answer that holds "]}": the answer runs from the marker to the LAST "]}", which is
# now inside that line, so it doesn't parse and the search fails.
echo $$ > "${0%/*}/engine.pid"  # where the suite checks that this process was stopped
echo '{"schedules":[]}'
echo 'debug: [1]}'
