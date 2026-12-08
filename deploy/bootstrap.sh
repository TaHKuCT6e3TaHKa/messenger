#!/usr/bin/env bash
# Первичная настройка свежего VPS под мессенджер.
# Запускать от root прямо после создания сервера:
#   bash bootstrap.sh api.virtual-farm.ru
set -euo pipefail

DOMAIN="${1:-}"
APP_DIR=/opt/messenger
DATA_DIR=/var/lib/messenger

if [ "$(id -u)" -ne 0 ]; then
  echo "Запустите от root (sudo bash bootstrap.sh ...)"
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive

echo "== пакеты =="
apt-get update
apt-get -y upgrade
apt-get install -y nginx certbot python3-certbot-nginx git curl ufw sqlite3 \
  build-essential python3 ca-certificates

echo "== Node.js =="
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
if [ "$NODE_MAJOR" -lt 20 ]; then
  if curl -fsSL https://deb.nodesource.com/setup_22.x -o /tmp/nodesource.sh; then
    bash /tmp/nodesource.sh
    apt-get install -y nodejs
  else
    echo "NodeSource недоступен — ставлю Node из репозитория Ubuntu"
    apt-get install -y nodejs npm
  fi
else
  echo "Node уже установлен: $(node -v)"
fi

node -v
npm -v

echo "== пользователь и каталоги =="
id -u messenger >/dev/null 2>&1 || adduser --disabled-password --gecos "" messenger
mkdir -p "$APP_DIR" "$DATA_DIR/uploads"
chown -R messenger:messenger "$APP_DIR" "$DATA_DIR"
chmod 750 "$DATA_DIR"

echo "== firewall =="
ufw allow OpenSSH
ufw allow 'Nginx Full'
ufw --force enable
ufw status

if [ -n "$DOMAIN" ]; then
  echo "Домен для HTTPS: $DOMAIN"
else
  echo "Домен не передан: замените api.example.com в deploy/nginx.conf вручную."
fi

cat <<'NEXT'
============================================================
Сервер подготовлен. Дальше — по DEPLOY.md:

1) Скопировать код с локальной машины:
   rsync -av --exclude node_modules --exclude 'backend/data' \
     --exclude 'backend/uploads' ./ messenger@<IP>:/opt/messenger/

2) Установить зависимости:
   cd /opt/messenger/backend && npm ci --omit=dev

3) Создать .env (npm run keys + backend/.env.example),
   владелец messenger:messenger, права 600.

4) systemd:
   cp /opt/messenger/deploy/messenger.service /etc/systemd/system/
   systemctl daemon-reload && systemctl enable --now messenger
   curl -s http://127.0.0.1:3000/api/health

5) nginx:
   cp /opt/messenger/deploy/nginx.conf /etc/nginx/sites-available/messenger
   sed -i 's/api.example.com/<домен>/g' /etc/nginx/sites-available/messenger
   ln -s /etc/nginx/sites-available/messenger /etc/nginx/sites-enabled/
   nginx -t && systemctl reload nginx

6) HTTPS:
   certbot --nginx -d <домен> --redirect

7) Бэкапы:
   cp /opt/messenger/deploy/backup.sh /usr/local/bin/messenger-backup
   chmod +x /usr/local/bin/messenger-backup
   (crontab пользователя messenger: 0 3 * * * /usr/local/bin/messenger-backup)
============================================================
NEXT
