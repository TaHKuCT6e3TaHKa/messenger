// Служебная проверка схемы: показывает таблицы, колонки и счётчики.
// Запуск: npm run db:inspect  (использует DATA_DIR из .env)
const db = require('../src/db');

const tables = db
  .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
  .all()
  .map((row) => row.name);

console.log('tables:', tables.join(', '));

for (const table of ['users', 'messages', 'uploads', 'groups']) {
  console.log(`${table}:`, db.pragma(`table_info(${table})`).map((c) => c.name).join(', '));
}

const count = (sql) => db.prepare(sql).get().c;
console.log('users:', count('SELECT COUNT(*) c FROM users'),
  '| admins:', count('SELECT COUNT(*) c FROM users WHERE is_admin = 1'));
console.log('messages:', count('SELECT COUNT(*) c FROM messages'),
  '| deletions:', count('SELECT COUNT(*) c FROM message_deletions'),
  '| reads:', count('SELECT COUNT(*) c FROM message_reads'),
  '| uploads:', count('SELECT COUNT(*) c FROM uploads'));

db.close();
