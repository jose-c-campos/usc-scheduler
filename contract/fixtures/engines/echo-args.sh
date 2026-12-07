#!/bin/sh
# A fake engine that writes the arguments the API gave it to engine.args (each followed by a NUL
# byte, so the suite compares them byte for byte), then prints an empty answer. The file, not the
# stream: the Java API forwards only the page's progress lines (D1).
echo $$ > "${0%/*}/engine.pid"  # where the suite checks that this process was stopped
printf '%s\000' "$@" > "${0%/*}/engine.args"
echo '{"schedules":[]}'
