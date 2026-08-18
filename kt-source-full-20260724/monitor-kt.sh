#!/bin/sh
set -eu
APP_URL="${KT_APP_URL:-https://kt.kenibuildstuff.com}"
DISK_LIMIT="${KT_DISK_LIMIT:-85}"
STATUS=$(curl -fsS --max-time 15 "$APP_URL/api/status")
echo "$STATUS" | grep -q '"database":true'
USED=$(df -P . | awk 'NR==2 {gsub("%","",$5); print $5}')
if [ "$USED" -ge "$DISK_LIMIT" ]; then
  echo "KT monitor: disk usage ${USED}% exceeds ${DISK_LIMIT}%" >&2
  exit 2
fi
echo "KT monitor: healthy; disk=${USED}%"
