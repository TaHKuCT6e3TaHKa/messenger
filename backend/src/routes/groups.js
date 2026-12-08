// Группы: создание, участники, роли, приглашения.

const express = require('express');
const { nanoid } = require('nanoid');
const db = require('../db');
const { authRequired } = require('../middlewares/auth');
const { canAccess, isGroupChatId, groupRole } = require('../chatAccess');
const { buildGroupInfo, isManager, isOwner, loadGroup, memberCount } = require('../groupUtils');
const { getIo } = require('../io');

const router = express.Router();

const MAX_MEMBERS = 100;
const MAX_NAME = 64;
const MAX_DESCRIPTION = 200;

const userExists = db.prepare('SELECT 1 AS ok FROM users WHERE id = ?');
const insertMember = db.prepare(
  'INSERT OR IGNORE INTO group_members (group_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)',
);
const deleteMember = db.prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?');
const findInvite = db.prepare('SELECT * FROM group_invites WHERE code = ?');

function validateName(name) {
  return typeof name === 'string' && name.trim().length > 0 && name.trim().length <= MAX_NAME;
}

function validateAvatar(uid, avatarId) {
  if (avatarId === undefined) return true;
  if (avatarId === null || avatarId === '') return true;
  if (typeof avatarId !== 'string') return false;
  const upload = db.prepare('SELECT uploader_id FROM uploads WHERE id = ?').get(avatarId);
  return !!upload && upload.uploader_id === uid;
}

// Сообщаем всем участникам, что состав или описание группы изменились.
function notifyGroupChanged(chatId, extraUserIds = []) {
  const io = getIo();
  if (!io) return;

  const members = db
    .prepare('SELECT user_id FROM group_members WHERE group_id = ?')
    .all(chatId)
    .map((row) => row.user_id);

  const targets = new Set([...members, ...extraUserIds]);
  for (const userId of targets) {
    io.to(`user:${userId}`).emit('chat:updated', { chatId });
  }
}

function ensureGroupAccess(req, res) {
  const chatId = String(req.params.id || '');
  if (!isGroupChatId(chatId)) {
    res.status(400).json({ error: 'Неверный идентификатор группы' });
    return null;
  }
  if (!canAccess(req.user.uid, chatId)) {
    res.status(403).json({ error: 'Нет доступа к группе' });
    return null;
  }
  return chatId;
}

// Создание группы: автор становится владельцем, участники добавляются сразу.
router.post('/', authRequired, (req, res) => {
  const { name, description, avatarId, memberIds } = req.body || {};
  if (!validateName(name)) return res.status(400).json({ error: 'Нужно название до 64 символов' });
  if (!validateAvatar(req.user.uid, avatarId)) {
    return res.status(400).json({ error: 'Некорректный аватар' });
  }

  const requested = Array.isArray(memberIds) ? memberIds : [];
  const members = [...new Set(requested)]
    .filter((id) => typeof id === 'string' && id && id !== req.user.uid && userExists.get(id))
    .slice(0, MAX_MEMBERS - 1);

  const chatId = `grp_${nanoid(12)}`;
  const now = Date.now();

  db.transaction(() => {
    db.prepare('INSERT INTO groups (id, name, description, avatar_id, created_by) VALUES (?, ?, ?, ?, ?)')
      .run(
        chatId,
        name.trim().slice(0, MAX_NAME),
        String(description || '').slice(0, MAX_DESCRIPTION),
        avatarId || null,
        req.user.uid,
      );
    insertMember.run(chatId, req.user.uid, 'owner', now);
    for (const memberId of members) insertMember.run(chatId, memberId, 'member', now);
  })();

  notifyGroupChanged(chatId, members);
  res.json(buildGroupInfo(chatId, req.user.uid));
});

// Вступление по коду приглашения.
router.post('/join', authRequired, (req, res) => {
  const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
  if (!code) return res.status(400).json({ error: 'Нужен код приглашения' });

  const invite = findInvite.get(code);
  if (!invite) return res.status(404).json({ error: 'Приглашение не найдено' });
  if (!loadGroup(invite.group_id)) return res.status(404).json({ error: 'Группа не найдена' });

  const alreadyMember = !!groupRole(invite.group_id, req.user.uid);
  if (!alreadyMember) {
    if (memberCount(invite.group_id) >= MAX_MEMBERS) {
      return res.status(400).json({ error: 'В группе нет свободных мест' });
    }
    insertMember.run(invite.group_id, req.user.uid, 'member', Date.now());
    notifyGroupChanged(invite.group_id);
  }

  const info = buildGroupInfo(invite.group_id, req.user.uid);
  res.json({ chatId: invite.group_id, name: info?.name ?? 'Группа' });
});

// Обновление названия, описания и аватара.
router.put('/:id', authRequired, (req, res) => {
  const chatId = ensureGroupAccess(req, res);
  if (!chatId) return undefined;
  if (!isManager(chatId, req.user.uid)) return res.status(403).json({ error: 'Нужны права администратора' });

  const { name, description, avatarId } = req.body || {};
  const group = loadGroup(chatId);
  if (!group) return res.status(404).json({ error: 'Группа не найдена' });

  if (name !== undefined && !validateName(name)) {
    return res.status(400).json({ error: 'Нужно название до 64 символов' });
  }
  if (!validateAvatar(req.user.uid, avatarId)) {
    return res.status(400).json({ error: 'Некорректный аватар' });
  }

  db.prepare('UPDATE groups SET name = ?, description = ?, avatar_id = ? WHERE id = ?').run(
    name === undefined ? group.name : name.trim().slice(0, MAX_NAME),
    description === undefined ? group.description : String(description).slice(0, MAX_DESCRIPTION),
    avatarId === undefined ? group.avatar_id : avatarId || null,
    chatId,
  );

  notifyGroupChanged(chatId);
  res.json(buildGroupInfo(chatId, req.user.uid));
});

// Добавление участника.
router.post('/:id/members', authRequired, (req, res) => {
  const chatId = ensureGroupAccess(req, res);
  if (!chatId) return undefined;
  if (!isManager(chatId, req.user.uid)) return res.status(403).json({ error: 'Нужны права администратора' });

  const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
  if (!userExists.get(userId)) return res.status(404).json({ error: 'Пользователь не найден' });
  if (groupRole(chatId, userId)) return res.json(buildGroupInfo(chatId, req.user.uid));
  if (memberCount(chatId) >= MAX_MEMBERS) return res.status(400).json({ error: 'В группе нет свободных мест' });

  insertMember.run(chatId, userId, 'member', Date.now());
  notifyGroupChanged(chatId, [userId]);
  res.json(buildGroupInfo(chatId, req.user.uid));
});

// Удаление участника.
router.delete('/:id/members/:userId', authRequired, (req, res) => {
  const chatId = ensureGroupAccess(req, res);
  if (!chatId) return undefined;
  if (!isManager(chatId, req.user.uid)) return res.status(403).json({ error: 'Нужны права администратора' });

  const targetId = req.params.userId;
  const targetRole = groupRole(chatId, targetId);
  if (!targetRole) return res.status(404).json({ error: 'Участник не найден' });
  if (targetRole === 'owner') return res.status(400).json({ error: 'Владельца удалить нельзя' });
  // Админ не может снимать других админов — это доступно только владельцу.
  if (targetRole === 'admin' && !isOwner(chatId, req.user.uid)) {
    return res.status(403).json({ error: 'Снять администратора может только владелец' });
  }

  deleteMember.run(chatId, targetId);
  notifyGroupChanged(chatId, [targetId]);
  res.json(buildGroupInfo(chatId, req.user.uid));
});

// Назначение и снятие администратора (только владелец).
router.patch('/:id/members/:userId', authRequired, (req, res) => {
  const chatId = ensureGroupAccess(req, res);
  if (!chatId) return undefined;
  if (!isOwner(chatId, req.user.uid)) return res.status(403).json({ error: 'Только владелец может менять роли' });

  const role = req.body?.role;
  if (role !== 'admin' && role !== 'member') return res.status(400).json({ error: 'Роль: admin или member' });

  const targetId = req.params.userId;
  const targetRole = groupRole(chatId, targetId);
  if (!targetRole) return res.status(404).json({ error: 'Участник не найден' });
  if (targetRole === 'owner') return res.status(400).json({ error: 'Роль владельца не меняется' });

  db.prepare('UPDATE group_members SET role = ? WHERE group_id = ? AND user_id = ?').run(role, chatId, targetId);
  notifyGroupChanged(chatId, [targetId]);
  res.json(buildGroupInfo(chatId, req.user.uid));
});

// Выход из группы. Владелец передаёт права следующему участнику.
router.post('/:id/leave', authRequired, (req, res) => {
  const chatId = ensureGroupAccess(req, res);
  if (!chatId) return undefined;

  const uid = req.user.uid;
  const role = groupRole(chatId, uid);
  const total = memberCount(chatId);

  if (total <= 1) {
    db.transaction(() => {
      db.prepare('DELETE FROM group_members WHERE group_id = ?').run(chatId);
      db.prepare('DELETE FROM group_invites WHERE group_id = ?').run(chatId);
      db.prepare('DELETE FROM groups WHERE id = ?').run(chatId);
    })();
    notifyGroupChanged(chatId, [uid]);
    return res.json({ ok: true, deleted: true });
  }

  if (role === 'owner') {
    const next = db
      .prepare(`SELECT user_id FROM group_members WHERE group_id = ? AND user_id <> ?
                ORDER BY CASE role WHEN 'admin' THEN 0 ELSE 1 END, joined_at
                LIMIT 1`)
      .get(chatId, uid);
    if (next) {
      db.prepare('UPDATE group_members SET role = ? WHERE group_id = ? AND user_id = ?')
        .run('owner', chatId, next.user_id);
    }
  }

  deleteMember.run(chatId, uid);
  notifyGroupChanged(chatId, [uid]);
  res.json({ ok: true });
});

// Удаление группы владельцем.
router.delete('/:id', authRequired, (req, res) => {
  const chatId = ensureGroupAccess(req, res);
  if (!chatId) return undefined;
  if (!isOwner(chatId, req.user.uid)) return res.status(403).json({ error: 'Удалить группу может только владелец' });

  notifyGroupChanged(chatId);
  db.transaction(() => {
    db.prepare('DELETE FROM group_members WHERE group_id = ?').run(chatId);
    db.prepare('DELETE FROM group_invites WHERE group_id = ?').run(chatId);
    db.prepare('DELETE FROM groups WHERE id = ?').run(chatId);
  })();

  res.json({ ok: true });
});

// Создание приглашения.
router.post('/:id/invites', authRequired, (req, res) => {
  const chatId = ensureGroupAccess(req, res);
  if (!chatId) return undefined;
  if (!isManager(chatId, req.user.uid)) return res.status(403).json({ error: 'Нужны права администратора' });

  const code = nanoid(12);
  db.prepare('INSERT INTO group_invites (code, group_id, created_by, created_at) VALUES (?, ?, ?, ?)')
    .run(code, chatId, req.user.uid, Date.now());

  res.json({ code, link: `messenger://join/${code}` });
});

// Список приглашений (для управления).
router.get('/:id/invites', authRequired, (req, res) => {
  const chatId = ensureGroupAccess(req, res);
  if (!chatId) return undefined;
  if (!isManager(chatId, req.user.uid)) return res.status(403).json({ error: 'Нужны права администратора' });

  const invites = db
    .prepare(`SELECT i.code, i.created_at, u.display_name AS author
              FROM group_invites i JOIN users u ON u.id = i.created_by
              WHERE i.group_id = ? ORDER BY i.created_at DESC`)
    .all(chatId);

  res.json(invites.map((invite) => ({ ...invite, link: `messenger://join/${invite.code}` })));
});

// Отзыв приглашения.
router.delete('/:id/invites/:code', authRequired, (req, res) => {
  const chatId = ensureGroupAccess(req, res);
  if (!chatId) return undefined;
  if (!isManager(chatId, req.user.uid)) return res.status(403).json({ error: 'Нужны права администратора' });

  db.prepare('DELETE FROM group_invites WHERE group_id = ? AND code = ?').run(chatId, req.params.code);
  res.json({ ok: true });
});

module.exports = router;
