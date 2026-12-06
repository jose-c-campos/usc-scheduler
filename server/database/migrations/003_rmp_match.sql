-- 003_rmp_match.sql: the RMP gate's columns on professors (claude/RMP_FIX_HANDOFF.md §3.4).
--
-- The ratings loader (ingestion/database/load_profs.py) keeps a rating only when the RateMyProfessors page
-- passes the gate: name + USC school + a review for a course this name teaches or taught. These columns record
-- what it saw and why, so every rating can be traced:
--   rmp_first_name, rmp_last_name, rmp_department: RMP's own values for the confirmed page (the department is
--                                                  for spot checks only, never evidence)
--   rmp_match:      confirmed | rejected | not_found (the gate), or cleansed (cleanse_profs.py blanked a row
--                   the gate never checked); NULL = never checked
--   rmp_evidence:   why, e.g. "name + USC main + course PHIL 317 (20271)" or "name matches (...), 0 reviews"
--   rmp_checked_at: when (UTC)
--
-- All nullable, so the engine and the API, which select named columns, are unaffected.
-- Applied by hand on prod (like 002). Safe to re-run: IF NOT EXISTS.

ALTER TABLE professors
  ADD COLUMN IF NOT EXISTS rmp_first_name TEXT,
  ADD COLUMN IF NOT EXISTS rmp_last_name  TEXT,
  ADD COLUMN IF NOT EXISTS rmp_department TEXT,
  ADD COLUMN IF NOT EXISTS rmp_match      TEXT
    CONSTRAINT professors_rmp_match_check CHECK (rmp_match IN ('confirmed', 'rejected', 'not_found', 'cleansed')),
  ADD COLUMN IF NOT EXISTS rmp_evidence   TEXT,
  ADD COLUMN IF NOT EXISTS rmp_checked_at TIMESTAMP;
