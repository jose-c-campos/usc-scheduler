#!/bin/sh
# A fake engine whose answer is cut short, with exit code 0. Before 2026-12-06 the route's
# JSON.parse threw in an event callback and took the whole API down.
echo $$ > "${0%/*}/engine.pid"  # where the suite checks that this process was stopped
echo 'Scoring schedules...'
echo '{"schedules":[{"id":1,"score":8.8,"classes":[{"code":"BUAD 307","sections":[]}'
