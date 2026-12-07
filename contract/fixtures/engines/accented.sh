#!/bin/sh
# An answer holding accented instructor names, written in one piece: they arrive unchanged.
echo $$ > "${0%/*}/engine.pid"  # where the suite checks that this process was stopped
echo 'Scoring schedules...'
echo '{"schedules":[{"id":1,"score":9,"classes":[{"code":"TAC 115","sections":[{"instructor":"José Peña, Zoë Ångström"}]}]}]}'
