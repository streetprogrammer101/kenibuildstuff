#!/bin/sh
APP_DIR="/home/kenixrwb/kt.kenibuildstuff.com"
PID_FILE="$APP_DIR/kt.pid"
if curl -fsS --max-time 3 http://127.0.0.1:8765/api/status >/dev/null 2>&1; then exit 0; fi
if [ -f "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE" 2>/dev/null)" 2>/dev/null; then exit 0; fi
if ! curl -fsS --max-time 3 http://127.0.0.1:8765/api/status >/dev/null 2>&1; then
  mkdir -p "$APP_DIR/logs"
  nohup "$APP_DIR/start-kt.sh" >> "$APP_DIR/logs/kt.log" 2>&1 & echo $! > "$PID_FILE"
fi
