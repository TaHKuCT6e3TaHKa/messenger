#!/data/data/com.termux/files/usr/bin/bash
# Публичный HTTPS-адрес для backend через Cloudflare Tunnel (сборка Termux).
#
#   bash deploy/termux-tunnel.sh
#
# Лог: ~/messenger-cloudflared.log

set -euo pipefail

if ! command -v cloudflared >/dev/null 2>&1; then
  echo "cloudflared не установлен: pkg install cloudflared" >&2
  exit 1
fi

if ! curl -fsS --max-time 3 http://127.0.0.1:3000/api/health >/dev/null 2>&1; then
  echo "Backend не отвечает. Сначала: bash deploy/termux-start.sh" >&2
  exit 1
fi

LOG="$HOME/messenger-cloudflared.log"
: > "$LOG"

if command -v pkill >/dev/null 2>&1; then
  pkill -f 'cloudflared tunnel' 2>/dev/null || true
  sleep 1
fi

echo "Запускаю cloudflared (http2, IPv4)..."
nohup cloudflared tunnel --url http://127.0.0.1:3000 --protocol http2 --edge-ip-version 4 >> "$LOG" 2>&1 &

URL=""
for _ in $(seq 1 60); do
  sleep 1
  URL=$(grep -Eo 'https://[a-z0-9-]+\.trycloudflare\.com' "$LOG" | head -n 1 || true)
  if grep -q 'Registered tunnel connection' "$LOG"; then
    break
  fi
done

if [ -z "$URL" ]; then
  echo "Не удалось получить адрес. Лог:" >&2
  tail -n 30 "$LOG" >&2
  exit 1
fi

if ! grep -q 'Registered tunnel connection' "$LOG"; then
  echo "Адрес получен, но туннель не зарегистрировался. Лог:" >&2
  tail -n 30 "$LOG" >&2
  exit 1
fi

echo
echo "Публичный адрес: $URL"
echo "Для app/.env:    EXPO_PUBLIC_API_URL=$URL"
echo
echo "Проверка: $URL/api/health"
