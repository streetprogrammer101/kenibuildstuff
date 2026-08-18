#!/bin/sh
set -eu
ENV_FILE="/home/kenixrwb/.kbs-push-worker.env"
WORKER="/home/kenixrwb/push_worker.php"
if [ ! -r "$ENV_FILE" ]; then
  echo "Missing $ENV_FILE" >&2
  exit 2
fi
umask 077
set -a
. "$ENV_FILE"
set +a
exec /usr/local/bin/php "$WORKER"
