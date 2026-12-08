#!/usr/bin/env bash
# Резервная копия мессенджера: база SQLite + загруженные файлы.
# Установка: cp deploy/backup.sh /usr/local/bin/messenger-backup && chmod +x ...
# Cron: 0 3 * * * /usr/local/bin/messenger-backup
set -euo pipefail

DATA_DIR="${DATA_DIR:-/var/lib/messenger}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/messenger}"
KEEP_DAYS="${KEEP_DAYS:-7}"
STAMP="$(date +%F-%H%M)"

mkdir -p "$BACKUP_DIR"

# .backup делает консистентный снимок работающей базы (WAL учитывается).
if [ -f "$DATA_DIR/messenger.db" ]; then
  sqlite3 "$DATA_DIR/messenger.db" ".backup '$BACKUP_DIR/db-$STAMP.sqlite'"
  echo "db -> $BACKUP_DIR/db-$STAMP.sqlite"
fi

if [ -d "$DATA_DIR/uploads" ]; then
  tar -czf "$BACKUP_DIR/uploads-$STAMP.tar.gz" -C "$DATA_DIR" uploads
  echo "uploads -> $BACKUP_DIR/uploads-$STAMP.tar.gz"
fi

# Ротация.
find "$BACKUP_DIR" -type f -mtime "+$KEEP_DAYS" -delete

echo "Готово. Снимков в каталоге: $(find "$BACKUP_DIR" -type f | wc -l)"
