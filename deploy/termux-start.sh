#!/data/data/com.termux/files/usr/bin/bash
# Запуск backend в фоне внутри Termux.
#
#   bash deploy/termux-start.sh
#
# Лог: ~/messenger-backend.log, остановка: pkill -f 'node src/server.js'

set -euo pipefail

cd "$(dirname "$0")/../backend"

termux-wake-lock 2>/dev/null || true

if curl -fsS --max-time 3 http://127.0.0.1:3000/api/health >/dev/null 2>&1; then
  echo "Backend уже запущен."
  curl -fsS http://127.0.0.1:3000/api/health; echo
  exit 0
fi

LOG="$HOME/messenger-backend.log"
echo "Запускаю backend, лог: $LOG"
nohup node src/server.js >> "$LOG" 2>&1 &

for _ in $(seq 1 20); do
  sleep 1
  if curl -fsS --max-time 2 http://127.0.0.1:3000/api/health >/dev/null 2>&1; then
    echo "Backend отвечает:"
    curl -fsS http://127.0.0.1:3000/api/health; echo
    exit 0
  fi
done

echo "Backend не ответил за 20 секунд. Последние строки лога:" >&2
tail -n 20 "$LOG" >&2 || true
exit 1
