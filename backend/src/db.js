// База данных: схема, миграции, индексы.
//
// Схема создаётся через CREATE TABLE IF NOT EXISTS, поэтому для уже существующих баз
// нужны явные миграции (addColumn) — иначе новая колонка просто не появится и сервер
// упадёт на первом INSERT.

const Database = require('better-sqlite3');
const path = require('path');
const { DATA_DIR } = require('./config');

const db = new Database(path.join(DATA_DIR, 'messenger.db'));

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');
db.pragma('synchronous = NORMAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id            TEXT PRIMARY KEY,
    username      TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    display_name  TEXT NOT NULL,
    bio           TEXT DEFAULT '',
    avatar_id     TEXT,
    is_admin      INTEGER DEFAULT 0,
    last_seen     INTEGER DEFAULT 0,
    created_at    INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS messages (
    id            TEXT PRIMARY KEY,
    sender_id     TEXT NOT NULL,
    chat_id       TEXT NOT NULL,
    type          TEXT NOT NULL DEFAULT 'text',
    content       TEXT,
    file_id       TEXT,
    duration      REAL DEFAULT 0,
    reply_to_id   TEXT,
    client_id     TEXT,
    is_deleted    INTEGER DEFAULT 0,
    created_at    INTEGER NOT NULL
  );

  -- Прочтения: отдельная строка на пару (сообщение, читатель).
  -- Глобальная колонка messages.status не позволяла отличить «прочитал один
  -- участник группы» от «прочитали все».
  CREATE TABLE IF NOT EXISTS message_reads (
    message_id TEXT NOT NULL,
    user_id    TEXT NOT NULL,
    read_at    INTEGER NOT NULL,
    PRIMARY KEY (message_id, user_id)
  );

  -- Удаление «у себя»: нормализованная таблица вместо JSON-массива в messages.deleted_for
  -- (его приходилось фильтровать через LIKE '%uid%', без индекса).
  CREATE TABLE IF NOT EXISTS message_deletions (
    message_id TEXT NOT NULL,
    user_id    TEXT NOT NULL,
    PRIMARY KEY (message_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS uploads (
    id            TEXT PRIMARY KEY,
    uploader_id   TEXT NOT NULL,
    original_name TEXT NOT NULL,
    mime_type     TEXT NOT NULL,
    size          INTEGER NOT NULL,
    enc_path      TEXT NOT NULL,
    iv            TEXT NOT NULL,
    tag           TEXT NOT NULL,
    width         INTEGER,
    height        INTEGER,
    created_at    INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS push_subscriptions (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL,
    ntfy_topic TEXT NOT NULL,
    platform   TEXT DEFAULT 'android',
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS groups (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    description TEXT DEFAULT '',
    avatar_id   TEXT,
    created_by  TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_messages_chat      ON messages(chat_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_messages_reply     ON messages(reply_to_id);
  CREATE INDEX IF NOT EXISTS idx_messages_file      ON messages(file_id);
  CREATE INDEX IF NOT EXISTS idx_uploads_uploader   ON uploads(uploader_id);
  CREATE INDEX IF NOT EXISTS idx_push_user          ON push_subscriptions(user_id);
  CREATE INDEX IF NOT EXISTS idx_reads_user         ON message_reads(user_id);
  CREATE INDEX IF NOT EXISTS idx_deletions_user     ON message_deletions(user_id);
`);

function tableColumns(table) {
  return db.pragma(`table_info(${table})`).map((column) => column.name);
}

function addColumn(table, column, definition) {
  if (!tableColumns(table).includes(column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    return true;
  }
  return false;
}

// --- Миграции для баз, созданных до текущей версии схемы ---
addColumn('users', 'is_admin', 'INTEGER DEFAULT 0');
addColumn('users', 'bio', "TEXT DEFAULT ''");
addColumn('users', 'avatar_id', 'TEXT');
addColumn('messages', 'duration', 'REAL DEFAULT 0');
addColumn('messages', 'client_id', 'TEXT');
addColumn('messages', 'is_deleted', 'INTEGER DEFAULT 0');
addColumn('groups', 'avatar_id', 'TEXT');
addColumn('groups', 'created_by', 'TEXT');
addColumn('uploads', 'width', 'INTEGER');
addColumn('uploads', 'height', 'INTEGER');

// Индекс по колонке, которую добавляет миграция, создаётся ПОСЛЕ неё: иначе на
// существующей базе CREATE TABLE IF NOT EXISTS не добавит колонку, и индекс упадёт
// с «no such column».
db.exec(`
  CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_client
    ON messages(sender_id, client_id) WHERE client_id IS NOT NULL;
`);

// Перенос старых «удалено у себя» из JSON-массива в таблицу.
(function migrateDeletedFor() {
  if (!tableColumns('messages').includes('deleted_for')) return;
  const rows = db
    .prepare("SELECT id, deleted_for FROM messages WHERE deleted_for IS NOT NULL AND deleted_for NOT IN ('', '[]')")
    .all();
  if (rows.length === 0) return;
  const insert = db.prepare('INSERT OR IGNORE INTO message_deletions (message_id, user_id) VALUES (?, ?)');
  db.transaction(() => {
    for (const row of rows) {
      let ids = [];
      try {
        ids = JSON.parse(row.deleted_for);
      } catch {
        ids = [];
      }
      if (Array.isArray(ids)) {
        for (const uid of ids) if (typeof uid === 'string' && uid) insert.run(row.id, uid);
      }
      db.prepare("UPDATE messages SET deleted_for = '[]' WHERE id = ?").run(row.id);
    }
  })();
})();

// Первый зарегистрированный пользователь становится администратором общего чата.
(function bootstrapAdmin() {
  const hasAdmin = db.prepare('SELECT 1 FROM users WHERE is_admin = 1 LIMIT 1').get();
  if (hasAdmin) return;
  const first = db.prepare('SELECT id FROM users ORDER BY created_at LIMIT 1').get();
  if (first) db.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').run(first.id);
})();

const groupExists = db.prepare("SELECT id FROM groups WHERE id = 'group'").get();
if (!groupExists) {
  db.prepare("INSERT INTO groups (id, name, description) VALUES ('group', 'Общий чат', 'Главный чат')").run();
}

module.exports = db;
