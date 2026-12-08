#!/data/data/com.termux/files/usr/bin/bash
# Запуск ИМЕНОВАННОГО туннеля Cloudflare по токену (постоянный адрес).
#
# Токен берётся из дашборда Cloudflare: Zero Trust -> Networks -> Tunnels -> ваш туннель -> Install.
# Положить токен в файл (рекомендуется, чтобы не светить в истории команд):
#   mkdir -p ~/.cloudflare && printf '%s' '<ТОКЕН>' > ~/.cloudflare/tunnel-token
#   chmod 600 ~/.cloudflare/tunnel-token
#
#   bash deploy/termux-named-tunnel.sh

set -euo pipefail

TOKEN_FILE="$HOME/.cloudflare/tunnel-token"
if [ -n "${CF_TUNNEL_TOKEN:-}" ]; then
  TOKEN="$CF_TUNNEL_TOKEN"
elif [ -f "$TOKEN_FILE" ]; then
  TOKEN="$(cat "$TOKEN_FILE")"
else
  echo "Нет токена: создайте $TOKEN_FILE или задайте CF_TUNNEL_TOKEN" >&2
  exit 1
fi

if curl -fsS --max-time 3 http://127.0.0.1:3000/api/health >/dev/null 2>&1; then
  echo "Backend отвечает."
else
  echo "Backend не отвечает — сначала bash deploy/termux-start.sh" >&2
  exit 1
fi

termux-wake-lock || true

pkill -f "cloudflared tunnel" 2>/dev/null || true
sleep 1

nohup cloudflared tunnel --no-autoupdate run --token "$TOKEN" >> "$HOME/cf-named.log" 2>&1 &
echo $! > "$HOME/tunnel.pid"

sleep 12
tail -n 20 "$HOME/cf-named.log"

echo
echo "Проверьте адрес: https://api.virtual-farm.ru/api/health"
