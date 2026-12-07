#!/bin/sh
# A fake engine that writes the environment the API gave it to engine.env, then prints an empty
# answer. Express passes its whole environment; Java passes only the 5 database settings and PATH (D4).
echo $$ > "${0%/*}/engine.pid"  # where the suite checks that this process was stopped
env > "${0%/*}/engine.env"
echo '{"schedules":[]}'
