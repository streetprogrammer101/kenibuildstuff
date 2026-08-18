#!/bin/sh
set -eu
URL="https://kt.kenibuildstuff.com/api/status"
BODY="$(curl -fsS --max-time 15 "$URL")"
case "$BODY" in
  *'"database":true'*) exit 0 ;;
  *) echo "KT health check failed: $BODY" >&2; exit 1 ;;
esac
