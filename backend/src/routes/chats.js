const express = require('express');
const db = require('../db');
const { authRequired, requireAdmin } = require('../middlewares/auth');
const { canAccess, parseChatId } = require('../chatAccess');
const { isOnline } = require('../presence');
const { fileUrl, messagePreview } = require('../serialize');
const { buildGroupInfo } = require('../groupUtils');
const { tryDecText } = require('../crypto');

const router = express.Router();

// Последнее сообщение чата, видимое этому пользователю.
const lastMessageStmt = db.prepare(`
  SELECT m.id, m.type, m.content, m.sender_id, m.created_at, u.display_name AS sender_name
  FROM messages m
  JOIN users u ON u.id = m.sender_id
  WHERE m.chat_id = ?
    AND m.is_deleted = 0
    AND NOT EXISTS (SELECT 1 FROM message_deletions d WHERE d.message_id = m.id AND d.user_id = ?)
  ORDER BY m.created_at DESC, m.rowid DESC
  LIMIT 1
`);

// Непрочитанные: чужие сообщения без отметки о прочтении и не скрытые «у себя».
const unreadStmt = db.prepare(`
  SELECT COUNT(*) AS total
  FROM messages m
  WHERE m.chat_id = ?
    AND m.sender_id <> ?
    AND m.is_deleted = 0
    AND NOT EXISTS (SELECT 1 FROM message_reads r WHERE r.message_id = m.id AND r.user_id = ?)
    AND NOT EXISTS (SELECT 1 FROM message_deletions d WHERE d.message_id = m.id AND d.user_id = ?)
`);

const peerStmt = db.prepare(
  'SELECT id, username, display_name, avatar_id, last_seen FROM users WHERE id = ?',
);

function summarize(uid, chatId, meta) {
  const last = lastMessageStmt.get(chatId, uid);
  const unread = unreadStmt.get(chatId, uid, uid, uid).total;

  return {
    id: chatId,
    type: meta.type,
    name: meta.name,
    avatarId: meta.avatarId ?? null,
    avatarUrl: fileUrl(meta.avatarId ?? null),
    peerId: meta.peerId ?? null,
    online: meta.online ?? false,
    lastSeen: meta.lastSeen ?? 0,
    unread,
    lastActivityAt: last?.created_at ?? 0,
    lastMessage: last
      ? {
          id: last.id,
          type: last.type,
          text: last.type === 'text' ? tryDecText(last.content) : null,
          preview: messagePreview({ type: last.type, text: null }),
          senderId: last.sender_id,
          senderName: last.sender_name,
          createdAt: last.created_at,
          isMine: last.sender_id === uid,
        }
      : null,
  };
}

// Список чатов: последнее сообщение и число непрочитанных.
router.get('/', authRequired, (req, res) => {
  const uid = req.user.uid;

  const items = [];

  // Группы пользователя показываем всегда, даже если переписки ещё нет.
  const groups = db
    .prepare(`SELECT g.* FROM groups g JOIN group_members m ON m.group_id = g.id WHERE m.user_id = ?`)
    .all(uid);

  for (const group of groups) {
    items.push(
      summarize(uid, group.id, {
        type: 'group',
        name: group.name,
        avatarId: group.avatar_id,
      }),
    );
  }

  // Личные чаты — только те, где уже есть сообщения.
  const chatIds = db
    .prepare('SELECT DISTINCT chat_id FROM messages WHERE is_deleted = 0')
    .all()
    .map((row) => row.chat_id);

  for (const chatId of chatIds) {
    const chat = parseChatId(chatId);
    if (!chat || chat.type !== 'dm' || !canAccess(uid, chatId)) continue;

    const peerId = chat.members.find((memberId) => memberId !== uid);
    const peer = peerId ? peerStmt.get(peerId) : null;
    if (!peer) continue;

    items.push(
      summarize(uid, chat.id, {
        type: 'dm',
        name: peer.display_name,
        avatarId: peer.avatar_id,
        peerId: peer.id,
        online: isOnline(peer.id),
        lastSeen: peer.last_seen || 0,
      }),
    );
  }

  const settingsRows = db
    .prepare('SELECT chat_id, pinned, muted, archived FROM chat_settings WHERE user_id = ?')
    .all(uid);
  const settings = new Map(settingsRows.map((row) => [row.chat_id, row]));

  for (const item of items) {
    const flags = settings.get(item.id);
    item.pinned = !!flags?.pinned;
    item.muted = !!flags?.muted;
    item.archived = !!flags?.archived;
  }

  // Закреплённые чаты всегда сверху, внутри групп — по времени активности.
  items.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.lastActivityAt - a.lastActivityAt;
  });
  res.json(items);
});

router.get('/:chatId/info', authRequired, (req, res) => {
  const { chatId } = req.params;
  const chat = parseChatId(chatId);
  if (!chat || !canAccess(req.user.uid, chatId)) {
    return res.status(403).json({ error: 'Нет доступа к этому чату' });
  }

  if (chat.type === 'group') {
    const info = buildGroupInfo(chatId, req.user.uid);
    if (!info) return res.status(404).json({ error: 'Группа не найдена' });
    return res.json(info);
  }

  const peerId = chat.members.find((id) => id !== req.user.uid);
  const peer = db
    .prepare('SELECT id, username, display_name, bio, avatar_id, last_seen FROM users WHERE id = ?')
    .get(peerId);
  if (!peer) return res.status(404).json({ error: 'Пользователь не найден' });

  res.json({
    type: 'dm',
    id: chatId,
    name: peer.display_name,
    username: peer.username,
    bio: peer.bio || '',
    avatarId: peer.avatar_id || null,
    avatarUrl: fileUrl(peer.avatar_id),
    online: isOnline(peer.id),
    lastSeen: peer.last_seen || 0,
    peerId: peer.id,
    canEdit: false,
  });
});

// Личные настройки чата: закрепление, отключение уведомлений, архив.
router.put('/:chatId/settings', authRequired, (req, res) => {
  const { chatId } = req.params;
  if (!canAccess(req.user.uid, chatId)) return res.status(403).json({ error: 'Нет доступа к чату' });

  const { pinned, muted, archived } = req.body || {};
  const existing = db
    .prepare('SELECT pinned, muted, archived FROM chat_settings WHERE user_id = ? AND chat_id = ?')
    .get(req.user.uid, chatId);

  const flag = (value, current) => (value === undefined ? current : value ? 1 : 0);
  const next = {
    pinned: flag(pinned, existing?.pinned ?? 0),
    muted: flag(muted, existing?.muted ?? 0),
    archived: flag(archived, existing?.archived ?? 0),
  };

  db.prepare(`INSERT INTO chat_settings (user_id, chat_id, pinned, muted, archived)
              VALUES (?, ?, ?, ?, ?)
              ON CONFLICT(user_id, chat_id)
              DO UPDATE SET pinned = excluded.pinned, muted = excluded.muted, archived = excluded.archived`)
    .run(req.user.uid, chatId, next.pinned, next.muted, next.archived);

  res.json({ ok: true, ...next });
});
// Редактирование общего чата — только администратору.
router.put('/group', authRequired, requireAdmin, (req, res) => {
  const { name, description, avatarId } = req.body || {};
  if (typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'Нужно название' });
  }
  db.prepare('UPDATE groups SET name = ?, description = ?, avatar_id = ? WHERE id = ?')
    .run(name.trim().slice(0, 64), String(description || '').slice(0, 200), avatarId || null, 'group');
  res.json({ ok: true });
});

router.get('/:chatId/media', authRequired, (req, res) => {
  const { chatId } = req.params;
  if (!canAccess(req.user.uid, chatId)) {
    return res.status(403).json({ error: 'Нет доступа к этому чату' });
  }

  const rows = db.prepare(`
    SELECT m.id, m.type, m.file_id, m.created_at, u.display_name AS sender_name,
           up.original_name AS file_name, up.mime_type AS file_mime, up.size AS file_size
    FROM messages m
    JOIN users u ON u.id = m.sender_id
    LEFT JOIN uploads up ON up.id = m.file_id
    WHERE m.chat_id = ?
      AND m.type IN ('image', 'video', 'file', 'audio')
      AND m.is_deleted = 0
      AND NOT EXISTS (SELECT 1 FROM message_deletions d WHERE d.message_id = m.id AND d.user_id = ?)
    ORDER BY m.created_at DESC
    LIMIT 200
  `).all(chatId, req.user.uid);

  res.json(rows.map((row) => ({
    id: row.id,
    type: row.type,
    fileId: row.file_id,
    fileUrl: fileUrl(row.file_id),
    fileName: row.file_name || null,
    fileMime: row.file_mime || null,
    fileSize: row.file_size ?? null,
    createdAt: row.created_at,
    senderName: row.sender_name,
  })));
});

module.exports = router;
