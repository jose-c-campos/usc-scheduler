#!/bin/sh
# A progress line written in two pieces 0.5 s apart, so the API reads it in two chunks. Express splits
# each chunk on its own and sends two `log` events, neither of which the page recognises; Java reads
# whole lines (D3).
echo $$ > "${0%/*}/engine.pid"  # where the suite checks that this process was stopped
echo 'Scoring schedules...'
printf 'Total scoring ti'
sleep 0.5
printf 'me: 17ms for 48 schedules (0.354167ms per schedule)\n'
echo '{"schedules":[]}'
