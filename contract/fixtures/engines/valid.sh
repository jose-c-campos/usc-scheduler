#!/bin/sh
# A fake engine: a real search's output on the engine's test fixture (TAC 115 + BUAD 307,
# made-up instructors, 2026-12-06), cut to one schedule. The route streams each line before
# the answer as a `log` event (the page reads three of them for its progress text), then
# sends the answer as `done`.
echo $$ > "${0%/*}/engine.pid"  # where the suite checks that this process was stopped
cat <<'EOF'
Generating all valid schedules from 2 spots...
Preparing spot options for 2 spots:
  Spot 0 has 1 class options: 'TAC 115'
  Spot 1 has 1 class options: 'BUAD 307'
Looking up sections for class: 'TAC 115'
  [Bundles] TAC 115: 16 options from 8 lectures
Looking up sections for class: 'BUAD 307'
  [Bundles] BUAD 307: 4 options from 6 lectures (4 full)
[Generator] after spot 1: 48 schedules built (total build time so far: 4ms)
Total schedule building time: 4ms for 48 schedules
Found 48 valid schedules
Scoring schedules...
Using 2 threads for parallel schedule evaluation
Total scoring time: 17ms for 48 schedules (0.354167ms per schedule)
Diversifying schedules to ensure variety...
{"schedules":[{"id":1,"score":8.8,"avgProfRating":4.50,"avgDifficulty":2.40,"classes":[{"code":"BUAD 307","sections":[{"type":"Lecture","days":"Mon","time":"12:00 pm-1:20 pm","instructor":"Instructor 08","section_number":"14800","location":"TBA","seats_registered":149,"seats_total":152,"ratings":{"quality":4.50,"difficulty":2.40,"would_take_again":57.00,"course_quality":null,"course_difficulty":null}},{"type":"Discussion","days":"Mon","time":"5:30 pm-6:50 pm","instructor":"Instructor 08","section_number":"14804","location":"TBA","seats_registered":37,"seats_total":38,"ratings":{"quality":4.50,"difficulty":2.40,"would_take_again":57.00,"course_quality":null,"course_difficulty":null}}]},{"code":"TAC 115","sections":[{"type":"Lecture/Lab","days":"Tue, Thu","time":"10:00 am-10:50 am","instructor":"","section_number":"31807","location":"TBA","seats_registered":34,"seats_total":60,"ratings":null},{"type":"Quiz","days":"Fri","time":"2:00 pm-2:50 pm","instructor":"","section_number":"31889","location":"TBA","seats_registered":74,"seats_total":300,"ratings":null}]}]}]}
EOF
