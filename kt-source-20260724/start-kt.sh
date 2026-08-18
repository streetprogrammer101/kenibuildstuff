#!/bin/sh
export PATH="/home/kenixrwb/opt/node-v22.14.0-linux-x64/bin:$PATH"
export NODE_ENV=production
cd /home/kenixrwb/kt.kenibuildstuff.com || exit 1
exec node server-mysql.js
