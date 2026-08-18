#!/bin/bash
set -e
tmp=$(mktemp)
crontab -l 2>/dev/null > "$tmp" || true
grep -v 'reminder-worker-mysql.js' "$tmp" > "${tmp}.new"
mv "${tmp}.new" "$tmp"
printf '%s\n' '*/10 * * * * cd /home/kenixrwb/kt.kenibuildstuff.com && /home/kenixrwb/opt/node-v22.14.0-linux-x64/bin/node reminder-worker-mysql.js >> /home/kenixrwb/kt.kenibuildstuff.com/logs/reminder.log 2>&1' >> "$tmp"
crontab "$tmp"
rm -f "$tmp"
crontab -l
