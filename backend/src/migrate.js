// Разовые миграции данных, требующие кода (а не только SQL).
// Вызывается один раз при старте приложения; повторный запуск безопасен.

const db = require('./db');
const { dmChatId } = require('./chatAccess');

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

function resolveLegacyMembers(body) {
  const userExists = db.prepare('SELECT 1 AS ok FROM users WHERE id = ?');
  for (let i = 1; i < body.length - 1; i += 1) {
    if (body[i] !== '_') continue;
    const a = body.slice(0, i);
    const b = body.slice(i + 1);
    if (!ID_RE.test(a) || !ID_RE.test(b)) continue;
    if (userExists.get(a) && userExists.get(b)) return [a, b].sort();
  }
  return null;
}

// dm_<a>_<b> -> dm_<a>.<b>: старый формат невозможно разобрать однозначно
// (в nanoid есть «_»), поэтому переносим данные на новый формат.
function migrateLegacyChatIds() {
  const rows = db.prepare('SELECT DISTINCT chat_id FROM messages').all();
  const legacy = rows
    .map((row) => row.chat_id)
    .filter((chatId) => typeof chatId === 'string' && chatId.startsWith('dm_') && !chatId.includes('.'));

  if (legacy.length === 0) return 0;

  const update = db.prepare('UPDATE messages SET chat_id = ? WHERE chat_id = ?');
  let migrated = 0;

  db.transaction(() => {
    for (const chatId of legacy) {
      const members = resolveLegacyMembers(chatId.slice(3));
      if (!members) continue;
      const canonical = dmChatId(members[0], members[1]);
      if (canonical !== chatId) {
        update.run(canonical, chatId);
        migrated += 1;
      }
    }
  })();

  if (migrated > 0) console.log(`[migrate] chat ids updated: ${migrated}`);
  return migrated;
}

function runMigrations() {
  migrateLegacyChatIds();
}

module.exports = { runMigrations, migrateLegacyChatIds };
