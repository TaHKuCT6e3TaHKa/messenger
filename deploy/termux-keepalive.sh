#!/data/data/com.termux/files/usr/bin/bash
# Сторож: держит backend и Cloudflare-туннель живыми, делает бэкап раз в 6 часов.
#
#   nohup bash deploy/termux-keepalive.sh >/dev/null 2>&1 &
#
# Состояние: /sdcard/Download/keepalive.heartbeat (обновляется раз в 30 секунд)
# Бэкапы:    /sdcard/Download/messenger-backups/
# Новые URL туннеля: ~/tunnel-urls.txt (адрес меняется при перезапуске cloudflared)

set -uo pipefail

BACKEND_DIR="${BACKEND_DIR:-$HOME/messenger/backend}"
BK=/sdcard/Download/messenger-backups
HB=/sdcard/Download/keepalive.heartbeat
mkdir -p "$BK"

LAST_BACKUP=0

while true; do
  date >> "$HB"

  # backend: проверяем PID из файла (ps в Android показывает только имя процесса)
  if [ -f "$HOME/backend.pid" ] && kill -0 "$(cat "$HOME/backend.pid")" 2>/dev/null; then
    :
  else
    cd "$BACKEND_DIR" && nohup node src/server.js >> "$HOME/backend.log" 2>&1 &
    echo $! > "$HOME/backend.pid"
  fi

  # туннель: именованный (config.yml), по токену или быстрый
  if [ -f "$HOME/tunnel.pid" ] && kill -0 "$(cat "$HOME/tunnel.pid")" 2>/dev/null; then
    :
  elif [ -f "$HOME/.cloudflared/config.yml" ]; then
    nohup cloudflared tunnel run messenger >> "$HOME/cf-named.log" 2>&1 &
    echo $! > "$HOME/tunnel.pid"
  elif [ -f "$HOME/.cloudflare/tunnel-token" ]; then
    nohup cloudflared tunnel --no-autoupdate run \
      --token "$(cat "$HOME/.cloudflare/tunnel-token")" >> "$HOME/cf-named.log" 2>&1 &
    echo $! > "$HOME/tunnel.pid"
  else
    nohup cloudflared tunnel --url http://127.0.0.1:3000 \
      --protocol http2 --edge-ip-version 4 >> "$HOME/cf.log" 2>&1 &
    echo $! > "$HOME/tunnel.pid"
    sleep 12
    grep -Eo "https://[a-z0-9-]+\.trycloudflare\.com" "$HOME/cf.log" | tail -n 1 >> "$HOME/tunnel-urls.txt"
  fi

  # бэкап каждые 6 часов, храним 8 последних
  NOW=$(date +%s)
  if [ $((NOW - LAST_BACKUP)) -ge 21600 ]; then
    LAST_BACKUP=$NOW
    tar -czf "$BK/backup-$(date +%F-%H%M).tgz" -C "$BACKEND_DIR" data uploads 2>/dev/null
    ls -1t "$BK"/*.tgz 2>/dev/null | tail -n +9 | while read -r f; do rm -f "$f"; done
  fi

  sleep 30
done
