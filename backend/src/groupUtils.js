// Общие операции с группами: участники, роли, описание для клиента.

const db = require('./db');
const { isOnline } = require('./presence');
const { fileUrl } = require('./serialize');
const { groupRole, isGroupMember } = require('./chatAccess');

const groupStmt = db.prepare('SELECT * FROM groups WHERE id = ?');

const membersStmt = db.prepare(`
  SELECT u.id, u.display_name, u.avatar_id, u.bio, u.last_seen, m.role, m.joined_at
  FROM group_members m
  JOIN users u ON u.id = m.user_id
  WHERE m.group_id = ?
  ORDER BY
    CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END,
    u.display_name COLLATE NOCASE
`);

function loadGroup(chatId) {
  return groupStmt.get(chatId) || null;
}

function loadMembers(chatId) {
  return membersStmt.all(chatId);
}

function isManager(chatId, uid) {
  const role = groupRole(chatId, uid);
  return role === 'owner' || role === 'admin';
}

function isOwner(chatId, uid) {
  return groupRole(chatId, uid) === 'owner';
}

function memberCount(chatId) {
  return db.prepare('SELECT COUNT(*) AS total FROM group_members WHERE group_id = ?').get(chatId).total;
}

// Описание группы в том же формате, что и у личного чата (плюс роли и права).
function buildGroupInfo(chatId, uid) {
  const group = loadGroup(chatId);
  if (!group) return null;

  const myRole = groupRole(chatId, uid);
  const members = loadMembers(chatId).map((member) => ({
    id: member.id,
    displayName: member.display_name,
    avatarId: member.avatar_id || null,
    avatarUrl: fileUrl(member.avatar_id),
    role: member.role,
    online: isOnline(member.id),
    lastSeen: member.last_seen || 0,
  }));

  return {
    type: 'group',
    id: chatId,
    name: group.name,
    description: group.description || '',
    avatarId: group.avatar_id || null,
    avatarUrl: fileUrl(group.avatar_id),
    members,
    myRole: myRole || 'member',
    canEdit: myRole === 'owner' || myRole === 'admin',
    canManageMembers: myRole === 'owner' || myRole === 'admin',
    canDelete: myRole === 'owner',
  };
}

module.exports = {
  loadGroup,
  loadMembers,
  isManager,
  isOwner,
  memberCount,
  buildGroupInfo,
  isGroupMember,
};
