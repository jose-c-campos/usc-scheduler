#!/bin/sh
# A fake engine killed mid-search (a crash, or the out-of-memory killer): a few lines, then
# SIGKILL, so no answer and no exit code. Before 2026-12-06: `done` with {}, a blank page.
echo 'Generating all valid schedules from 1 spots...'
echo 'Scoring schedules...'
kill -KILL $$
