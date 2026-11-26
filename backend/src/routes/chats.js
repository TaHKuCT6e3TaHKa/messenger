const express = require('express');
const db = require('../db');
const { authRequired, requireAdmin } = require('../middlewares/auth');
const { canAccess, parseChatId } = require('../chatAccess');
const { isOnline } = require('../presence');
const { fileUrl } = require('../serialize');

const router = express.Router();

router.get('/:chatId/info', authRequired, (req, res) => {
  const { chatId } = req.params;
  const chat = parseChatId(chatId);
  if (!chat || !canAccess(req.user.uid, chatId)) {
    return res.status(403).json({ error: 'Нет доступа к этому чату' });
  }

  if (chat.type === 'group') {
    const group = db.prepare('SELECT * FROM groups WHERE id = ?').get('group');
    if (!group) return res.status(404).json({ error: 'Группа не найдена' });

    const members = db
      .prepare('SELECT id, display_name, avatar_id, is_admin, last_seen FROM users ORDER BY display_name COLLATE NOCASE')
      .all();
    const me = db.prepare('SELECT is_admin FROM users WHERE id = ?').get(req.user.uid);

    return res.json({
      type: 'group',
      id: 'group',
      name: group.name,
      description: group.description || '',
      avatarId: group.avatar_id || null,
      avatarUrl: fileUrl(group.avatar_id),
      canEdit: !!(me && me.is_admin),
      members: members.map((m) => ({
        id: m.id,
        displayName: m.display_name,
        avatarId: m.avatar_id || null,
        avatarUrl: fileUrl(m.avatar_id),
        isAdmin: !!m.is_admin,
        online: isOnline(m.id),
      })),
    });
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
    canEdit: false,
  });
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
