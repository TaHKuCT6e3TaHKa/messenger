#!/data/data/com.termux/files/usr/bin/bash
# Автозапуск после перезагрузки телефона.
#
# Требуется приложение Termux:Boot (F-Droid), затем скрипт кладётся сюда:
#   mkdir -p ~/.termux/boot
#   cp deploy/termux-boot.sh ~/.termux/boot/start.sh
#   chmod +x ~/.termux/boot/start.sh

termux-wake-lock || true

cp "$HOME/messenger/deploy/termux-keepalive.sh" "$HOME/keepalive.sh"
chmod +x "$HOME/keepalive.sh"

# не плодим второй экземпляр
if ! ps -A -o args 2>/dev/null | grep -q "bash $HOME/keepalive.sh"; then
  nohup bash "$HOME/keepalive.sh" >/dev/null 2>&1 &
fi
