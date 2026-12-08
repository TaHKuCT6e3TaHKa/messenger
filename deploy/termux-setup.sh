#!/data/data/com.termux/files/usr/bin/bash
# Подготовка Termux для backend мессенджера (проверено на Redmi Note 10s, Android 13, MIUI 14).
#
#   bash deploy/termux-setup.sh [путь-к-проекту]
#
# Важно: в Termux нет prebuilt-бинарников better-sqlite3 под Android, поэтому модуль
# собирается из исходников через node-gyp. Обычный `npm ci` падает на этом шаге — это нормально.

set -euo pipefail

if [ ! -d /data/data/com.termux/files/usr ]; then
  echo "Скрипт рассчитан на Termux (Android)." >&2
  exit 1
fi

PROJECT_DIR="${1:-$HOME/messenger}"
if [ ! -d "$PROJECT_DIR/backend" ]; then
  echo "Не найден проект в $PROJECT_DIR" >&2
  exit 1
fi

echo "== пакеты =="
# Официальное зеркало: у сторонних бывают рассинхронизированные libc++/openssl,
# из-за чего node и curl падают с "cannot locate symbol".
echo "deb https://packages-cf.termux.dev/apt/termux-main stable main" > "$PREFIX/etc/apt/sources.list"
export DEBIAN_FRONTEND=noninteractive
apt update
apt -y -o Dpkg::Options::=--force-confold full-upgrade
apt -y -o Dpkg::Options::=--force-confold install \
  nodejs python clang make sqlite openssh curl cloudflared git

termux-wake-lock || true

echo "== зависимости =="
cd "$PROJECT_DIR/backend"
npm ci --omit=dev || true

if [ ! -f node_modules/better-sqlite3/build/Release/better_sqlite3.node ]; then
  echo "== сборка better-sqlite3 из исходников =="
  (
    cd node_modules/better-sqlite3
    node "$PREFIX/lib/node_modules/npm/node_modules/node-gyp/bin/node-gyp.js" \
      rebuild --release --nodedir="$PREFIX" --jobs 2
  )
fi

node -e "const D = require('better-sqlite3'); new D(':memory:'); console.log('better-sqlite3: ok')"

echo "== .env =="
if [ -f .env ]; then
  echo "backend/.env уже есть — не трогаю"
else
  {
    echo "NODE_ENV=production"
    echo "PORT=3000"
    node scripts/generate-keys.js
    echo "TOKEN_TTL=30d"
    echo "FILE_URL_TTL_MS=604800000"
    echo "CORS_ORIGIN=*"
    echo "MAX_FILE_SIZE=26214400"
    echo "REGISTRATION_OPEN=1"
  } > .env
  chmod 600 .env
  echo "создан backend/.env с новыми JWT_SECRET и MASTER_KEY"
fi

echo
echo "Дальше:"
echo "  bash deploy/termux-start.sh      # запуск backend"
echo "  bash deploy/termux-tunnel.sh     # публичный адрес"
echo "  bash deploy/termux-keepalive.sh  # сторож: backend + туннель + бэкапы"
