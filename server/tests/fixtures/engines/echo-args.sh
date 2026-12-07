#!/bin/sh
# A fake engine that prints the arguments the route gave it, one per line, then an empty answer.
for arg in "$@"; do
  echo "arg: $arg"
done
echo '{"schedules":[]}'
