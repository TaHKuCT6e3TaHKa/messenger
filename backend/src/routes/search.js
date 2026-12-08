// Поиск по сообщениям: по одному чату или сразу по всем.
//
// Тексты хранятся в зашифрованном виде, поэтому LIKE по SQL невозможен — читаем
// последние сообщения и сверяем расшифрованный текст. Для небольшой переписки
// (несколько тысяч сообщений) это быстрый и предсказуемый вариант.

const express = require('express');
const db = require('../db');
const { authRequired } = require('../middlewares/auth');
const { canAccess, parseChatId } = require('../chatAccess');
const { fromMessageRow } = require('../serialize');
const { attachReactions } = require('../reactions');

const router = express.Router();

const MAX_SCAN = 5000;
const MAX_RESULTS = 40;
const MIN_QUERY = 2;

const SEARCH_QUERY = db.prepare(`
  SELECT m.id, m.sender_id, m.chat_id, m.type, m.content, m.file_id, m.duration, m.reply_to_id, m.client_id,
         m.album_id, m.edited_at, m.forward_from_id, m.forward_from_name, m.pinned_at, m.created_at,
         u.display_name AS sender_name, u.avatar_id AS sender_avatar_id,
         r.id AS reply_id, r.content AS reply_content, r.type AS reply_type, u2.display_name AS reply_sender_name,
         up.original_name AS file_name, up.mime_type AS file_mime, up.size AS file_size,
         up.width AS file_width, up.height AS file_height,
         0 AS read_by_other
  FROM messages m
  JOIN users u ON u.id = m.sender_id
  LEFT JOIN messages r ON r.id = m.reply_to_id AND r.chat_id = m.chat_id
  LEFT JOIN users u2 ON u2.id = r.sender_id
  LEFT JOIN uploads up ON up.id = m.file_id
  WHERE m.is_deleted = 0
    AND m.type = 'text'
    AND NOT EXISTS (SELECT 1 FROM message_deletions d WHERE d.message_id = m.id AND d.user_id = ?)
    AND (? IS NULL OR m.chat_id = ?)
  ORDER BY m.created_at DESC
  LIMIT ?
`);

router.get('/', authRequired, (req, res) => {
  const uid = req.user.uid;
  const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (rawQuery.length < MIN_QUERY) return res.json([]);

  const chatId = typeof req.query.chatId === 'string' && req.query.chatId ? req.query.chatId : null;
  if (chatId && !canAccess(uid, chatId)) return res.status(403).json({ error: 'forbidden' });

  const needle = rawQuery.toLowerCase();
  const rows = SEARCH_QUERY.all(uid, chatId, chatId, MAX_SCAN);

  const results = [];
  for (const row of rows) {
    if (results.length >= MAX_RESULTS) break;
    if (chatId ? row.chat_id !== chatId : !canAccess(uid, row.chat_id)) continue;

    const message = fromMessageRow(row);
    const text = message.text ?? '';
    if (!text.toLowerCase().includes(needle)) continue;

    results.push({ ...message, chatType: parseChatId(row.chat_id)?.type ?? 'dm' });
  }

  res.json(attachReactions(results, uid));
});

module.exports = router;
