#!/bin/sh
# A fake engine that never finishes and never stops printing, so lines are still arriving
# after the route has sent its last event. exec keeps the process id the route started.
exec yes 'still working'
