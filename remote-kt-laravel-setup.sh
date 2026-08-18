#!/bin/bash
set -e
ROOT=/home/kenixrwb/kt.kenibuildstuff.com
cd "$ROOT"

if [ -f .htaccess ]; then
  cp .htaccess .htaccess.node-backup-20260724
fi

rm -rf laravel
mkdir -p laravel
tar -xzf kt-laravel-20260724.tgz --strip-components=1 -C laravel

cp .env laravel/.env
APP_KEY_VALUE=$(head -c 32 /dev/urandom | base64 -w0)
MYSQL_HOST_VALUE=$(grep '^MYSQL_HOST=' .env | cut -d= -f2- || true)
MYSQL_PORT_VALUE=$(grep '^MYSQL_PORT=' .env | cut -d= -f2- || true)
MYSQL_DATABASE_VALUE=$(grep '^MYSQL_DATABASE=' .env | cut -d= -f2- || true)
MYSQL_USER_VALUE=$(grep '^MYSQL_USER=' .env | cut -d= -f2- || true)
MYSQL_PASSWORD_VALUE=$(grep '^MYSQL_PASSWORD=' .env | cut -d= -f2- || true)

cat >> laravel/.env <<EOF

APP_NAME=KT
APP_ENV=production
APP_DEBUG=false
APP_URL=https://kt.kenibuildstuff.com
APP_KEY=base64:${APP_KEY_VALUE}
SESSION_DRIVER=file
CACHE_STORE=file
QUEUE_CONNECTION=sync
DB_CONNECTION=mysql
DB_HOST=${MYSQL_HOST_VALUE}
DB_PORT=${MYSQL_PORT_VALUE:-3306}
DB_DATABASE=${MYSQL_DATABASE_VALUE}
DB_USERNAME=${MYSQL_USER_VALUE}
DB_PASSWORD=${MYSQL_PASSWORD_VALUE}
EOF

chmod -R u+rwX laravel/storage laravel/bootstrap/cache
cp laravel-root.htaccess.new .htaccess

php laravel/artisan optimize:clear
php laravel/artisan route:list --path=api
php laravel/artisan config:cache
php laravel/artisan route:cache
printf '\nLaravel install verified.\n'
