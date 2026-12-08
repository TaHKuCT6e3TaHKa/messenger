const express = require('express');
const db = require('../db');
const { authRequired } = require('../middlewares/auth');
const { canAccess, parseChatId } = require('../chatAccess');
const { fromMessageRow } = require('../serialize');
const { attachReactions } = require('../reactions');

const router = express.Router();

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

// Один запрос на всю выдачу истории:
// - статус «прочитано» считается для конкретного смотрящего (для DM — прочитал ли собеседник,
//   для группы — прочитал ли кто-то кроме автора);
// - удалённые «у себя» отфильтрованы через NOT EXISTS по нормализованной таблице;
// - цитата подтягивается только из того же чата (нельзя процитировать чужое сообщение);
// - файлы приходят с настоящим именем и типом.
const MESSAGES_QUERY = db.prepare(`
  SELECT m.id, m.sender_id, m.chat_id, m.type, m.content, m.file_id, m.duration, m.reply_to_id, m.client_id, m.album_id,
         m.edited_at, m.forward_from_id, m.forward_from_name, m.pinned_at, m.created_at,
         u.display_name AS sender_name, u.avatar_id AS sender_avatar_id,
         r.id AS reply_id,
         r.content AS reply_content, r.type AS reply_type, u2.display_name AS reply_sender_name,
         up.original_name AS file_name, up.mime_type AS file_mime, up.size AS file_size,
         up.width AS file_width, up.height AS file_height,
         CASE
           WHEN ? IS NOT NULL THEN EXISTS (
             SELECT 1 FROM message_reads mr WHERE mr.message_id = m.id AND mr.user_id = ?
           )
           ELSE EXISTS (
             SELECT 1 FROM message_reads mr WHERE mr.message_id = m.id AND mr.user_id <> m.sender_id
           )
         END AS read_by_other
  FROM messages m
  JOIN users u ON u.id = m.sender_id
  LEFT JOIN messages r ON r.id = m.reply_to_id AND r.chat_id = m.chat_id
  LEFT JOIN users u2 ON u2.id = r.sender_id
  LEFT JOIN uploads up ON up.id = m.file_id
  WHERE m.chat_id = ?
    AND m.is_deleted = 0
    AND NOT EXISTS (SELECT 1 FROM message_deletions d WHERE d.message_id = m.id AND d.user_id = ?)
    AND (? IS NULL OR m.created_at < ?)
  ORDER BY m.created_at DESC, m.rowid DESC
  LIMIT ?
`);

const PINNED_QUERY = db.prepare(`
  SELECT m.id, m.sender_id, m.chat_id, m.type, m.content, m.file_id, m.duration, m.reply_to_id, m.client_id, m.album_id,
         m.edited_at, m.forward_from_id, m.forward_from_name, m.pinned_at, m.created_at,
         u.display_name AS sender_name, u.avatar_id AS sender_avatar_id,
         r.id AS reply_id, r.content AS reply_content, r.type AS reply_type, u2.display_name AS reply_sender_name,
         up.original_name AS file_name, up.mime_type AS file_mime, up.size AS file_size,
         up.width AS file_width, up.height AS file_height,
         CASE
           WHEN ? IS NOT NULL THEN EXISTS (
             SELECT 1 FROM message_reads mr WHERE mr.message_id = m.id AND mr.user_id = ?
           )
           ELSE EXISTS (
             SELECT 1 FROM message_reads mr WHERE mr.message_id = m.id AND mr.user_id <> m.sender_id
           )
         END AS read_by_other
  FROM messages m
  JOIN users u ON u.id = m.sender_id
  LEFT JOIN messages r ON r.id = m.reply_to_id AND r.chat_id = m.chat_id
  LEFT JOIN users u2 ON u2.id = r.sender_id
  LEFT JOIN uploads up ON up.id = m.file_id
  WHERE m.chat_id = ?
    AND m.is_deleted = 0
    AND m.pinned_at IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM message_deletions d WHERE d.message_id = m.id AND d.user_id = ?)
  ORDER BY m.pinned_at DESC
  LIMIT 20
`);

// Закреплённые сообщения чата (для баннера).
router.get('/:chatId/pinned', authRequired, (req, res) => {
  const { chatId } = req.params;
  const chat = parseChatId(chatId);
  if (!chat || !canAccess(req.user.uid, chatId)) return res.status(403).json({ error: 'forbidden' });

  const peerId = chat.type === 'dm' ? chat.members.find((id) => id !== req.user.uid) : null;
  const rows = PINNED_QUERY.all(peerId, peerId, chatId, req.user.uid);
  res.json(attachReactions(rows.map(fromMessageRow), req.user.uid));
});
router.get('/:chatId', authRequired, (req, res) => {
  const { chatId } = req.params;
  const chat = parseChatId(chatId);
  if (!chat || !canAccess(req.user.uid, chatId)) {
    return res.status(403).json({ error: 'forbidden' });
  }

  const peerId = chat.type === 'dm' ? chat.members.find((id) => id !== req.user.uid) : null;

  const requestedLimit = parseInt(req.query.limit, 10);
  const limit = Math.min(Math.max(requestedLimit || DEFAULT_LIMIT, 1), MAX_LIMIT);

  const requestedBefore = parseInt(req.query.before, 10);
  const before = Number.isFinite(requestedBefore) && requestedBefore > 0 ? requestedBefore : null;

  const rows = MESSAGES_QUERY.all(peerId, peerId, chatId, req.user.uid, before, before, limit);
  const messages = rows.reverse().map(fromMessageRow);
  res.json(attachReactions(messages, req.user.uid));
});

module.exports = router;
