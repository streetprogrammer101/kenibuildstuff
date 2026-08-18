#!/bin/sh
set -eu
LOG_DIR="${KT_LOG_DIR:-/home/kenixrwb/kt.kenibuildstuff.com/logs}"
mkdir -p "$LOG_DIR"
for file in "$LOG_DIR"/*.log; do
  [ -f "$file" ] || continue
  if [ "$(wc -c < "$file")" -gt 5242880 ]; then
    mv "$file" "$file.1"
    : > "$file"
  fi
done
find "$LOG_DIR" -type f -name '*.log.1' -mtime +14 -delete
