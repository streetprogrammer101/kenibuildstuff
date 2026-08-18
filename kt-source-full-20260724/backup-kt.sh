#!/bin/sh
set -eu
APP_DIR="/home/kenixrwb/kt.kenibuildstuff.com"
BACKUP_DIR="/home/kenixrwb/kt-backups"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$BACKUP_DIR"
TMP="$BACKUP_DIR/kt-$STAMP.sql"
set -a
. "$APP_DIR/.env"
set +a
MYSQL_PWD="$MYSQL_PASSWORD" mysqldump --single-transaction --routines --events --host="$MYSQL_HOST" --port="$MYSQL_PORT" --user="$MYSQL_USER" "$MYSQL_DATABASE" > "$TMP"
gzip -f "$TMP"
UPLOADS_TMP="$BACKUP_DIR/uploads-$STAMP.tar"
tar -cf "$UPLOADS_TMP" -C "$APP_DIR" uploads 2>/dev/null || true
gzip -f "$UPLOADS_TMP"
find "$BACKUP_DIR" -type f \( -name 'kt-*.sql.gz' -o -name 'uploads-*.tar.gz' \) -mtime +14 -delete
echo "KT MySQL backup created: $TMP.gz and $UPLOADS_TMP.gz"
