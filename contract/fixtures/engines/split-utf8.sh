#!/bin/sh
# An accented instructor name in the answer, written in two pieces that split the 2 bytes of "é"
# (0xC3 0xA9) 0.5 s apart. Express decodes each chunk on its own and garbles the name; Java decodes
# the output as one UTF-8 stream (D3).
echo $$ > "${0%/*}/engine.pid"  # where the suite checks that this process was stopped
echo 'Scoring schedules...'
printf '{"schedules":[{"id":1,"score":9,"classes":[{"code":"TAC 115","sections":[{"instructor":"Jos\303'
sleep 0.5
printf '\251 Pe\303\261a"}]}]}]}\n'
