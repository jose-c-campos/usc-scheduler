#!/bin/sh
# A fake engine that ends normally (exit code 0) without printing an answer. Before
# 2026-12-06: `done` with {}, a blank page.
echo $$ > "${0%/*}/engine.pid"  # where the suite checks that this process was stopped
echo 'Generating all valid schedules from 1 spots...'
echo 'Found 0 valid schedules'
