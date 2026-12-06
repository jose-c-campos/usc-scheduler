-- Engine test fixture, extra: the exact-name rule for ratings (claude/SPRINT_HANDOFF.md §8.3.5, C3).
--
-- One invented course, TEST 400, in Spring 2027 (20271), with two lectures:
--   90001 (Mon 10:00 am), taught by Instructor 40: a professors row with no rating, like the
--         rows the RMP cleanse blanks;
--   90002 (Wed 10:00 am), taught by Instructor 41, rated 3.0.
-- And Instructor 400, rated 5.0, who teaches nothing here. "Instructor 40" is inside
-- "Instructor 400": the engine's old fallback (name ILIKE '%name%' LIMIT 1, no order) gave
-- 90001 Instructor 400's 5.0, so 90001 ranked first. With exact names it's unrated and 90002
-- ranks first (contract search exact-name-fallback). On 2026-12-04 production had real cases:
-- Hao Ji, Linda Ko and Yi Qi are each inside a longer name.
--
-- Everything here is invented. Load after spring2027.sql. Instructor 400 is inserted before
-- Instructor 40 on purpose: the old query took the first match in table order.
--   psql -v ON_ERROR_STOP=1 -f server/database/migrations/002_scheduling_schema.sql \
--        -f scheduler/tests/fixtures/spring2027.sql -f scheduler/tests/fixtures/ratings_edge_cases.sql

BEGIN;

INSERT INTO courses (code, title, semester) VALUES
  ('TEST 400', 'Invented course for the engine tests', '20271');

INSERT INTO sections (course_id, section_number, units, type, schedule, d_clearance, days_of_week,
                      start_time, end_time, instructors, num_students_enrolled, num_seats, bundle_key)
SELECT c.id, v.section_number, '{4.0}'::numeric[], 'Lecture', v.schedule, false, v.days::text[],
       v.start_time, v.end_time, v.instructors::text[], 0, 30, NULL
FROM courses c, (VALUES
  ('90001', 'Mon, 10:00-10:50 am', '{Mon}', '10:00 am', '10:50 am', '{"Instructor 40"}'),
  ('90002', 'Wed, 10:00-10:50 am', '{Wed}', '10:00 am', '10:50 am', '{"Instructor 41"}')
) AS v(section_number, schedule, days, start_time, end_time, instructors)
WHERE c.code = 'TEST 400' AND c.semester = '20271';

INSERT INTO professors (name, avg_rating, avg_difficulty, would_take_again_percent) VALUES
  ('Instructor 400', 5.0, 1.0, 100),
  ('Instructor 40', NULL, NULL, NULL),
  ('Instructor 41', 3.0, 3.0, 50);

COMMIT;
