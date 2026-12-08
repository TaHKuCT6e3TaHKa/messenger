// Реакции на сообщения: агрегирование для выдачи клиенту.
//
// Подготовленные запросы кэшируются по числу сообщений в пачке, чтобы не компилировать
// SQL с разным количеством «?» на каждый запрос истории.

const db = require('./db');

const statementCache = new Map();

function statementFor(count) {
  let statement = statementCache.get(count);
  if (!statement) {
    const placeholders = Array.from({ length: count }, () => '?').join(',');
    statement = db.prepare(`
      SELECT message_id, emoji, COUNT(*) AS total, MAX(CASE WHEN user_id = ? THEN 1 ELSE 0 END) AS mine
      FROM message_reactions
      WHERE message_id IN (${placeholders})
      GROUP BY message_id, emoji
      ORDER BY MIN(created_at)
    `);
    statementCache.set(count, statement);
  }
  return statement;
}

function reactionsFor(uid, messageIds) {
  const result = new Map();
  if (messageIds.length === 0) return result;

  const rows = statementFor(messageIds.length).all(uid, ...messageIds);
  for (const row of rows) {
    const list = result.get(row.message_id) || [];
    list.push({ emoji: row.emoji, count: row.total, mine: !!row.mine });
    result.set(row.message_id, list);
  }
  return result;
}

// Дополняет объекты сообщений полем reactions.
function attachReactions(messages, uid) {
  if (messages.length === 0) return messages;
  const byMessage = reactionsFor(
    uid,
    messages.map((message) => message.id),
  );
  for (const message of messages) {
    message.reactions = byMessage.get(message.id) || [];
  }
  return messages;
}

function reactionsForMessage(uid, messageId) {
  const byMessage = reactionsFor(uid, [messageId]);
  return byMessage.get(messageId) || [];
}

module.exports = { attachReactions, reactionsForMessage };
