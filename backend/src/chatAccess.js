// Единая логика доступа к чатам и файлам.
//
// Про chatId: id пользователей — nanoid, в алфавит которого входят «_» и «-».
// Поэтому старый формат dm_<a>_<b> неоднозначен: при id вида abc_def получается
// «dm_abc_def_ghi», и разбиение по «_» даёт три части вместо двух (в ~28% id есть «_»).
// Новый формат — dm_<a>.<b> («.» нет в алфавите nanoid), старые id разрешаются по БД.

const db = require('./db');

const DM_SEP = '.';
const LEGACY_DM_SEP = '_';
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

const userExists = db.prepare('SELECT 1 AS ok FROM users WHERE id = ?');
const legacyCache = new Map();

/** Канонический id личного чата (детерминированный по паре пользователей). */
function dmChatId(a, b) {
  const [first, second] = [a, b].sort();
  return `dm_${first}${DM_SEP}${second}`;
}

// Старые id: перебираем позиции «_» и проверяем, что обе части — реальные пользователи.
function resolveLegacyDmMembers(body) {
  if (legacyCache.has(body)) return legacyCache.get(body);

  let found = null;
  for (let i = 1; i < body.length - 1; i += 1) {
    if (body[i] !== LEGACY_DM_SEP) continue;
    const a = body.slice(0, i);
    const b = body.slice(i + 1);
    if (!ID_RE.test(a) || !ID_RE.test(b)) continue;
    if (userExists.get(a) && userExists.get(b)) {
      found = [a, b].sort();
      break;
    }
  }

  // Чата с несуществующим пользователем доступа не даст: uid всё равно сверяется с members.
  if (!found) {
    const parts = body.split(LEGACY_DM_SEP);
    if (parts.length === 2 && ID_RE.test(parts[0]) && ID_RE.test(parts[1])) {
      found = [parts[0], parts[1]].sort();
    }
  }

  legacyCache.set(body, found);
  return found;
}

/**
 * @returns {{type:'group', id:string, members:null}
 *          |{type:'dm', id:string, members:[string,string]}
 *          |null}
 */
// Идентификаторы групп: исторический 'group' и новые 'grp_<nanoid>'.
const GROUP_PREFIX = 'grp_';

function isGroupChatId(chatId) {
  return typeof chatId === 'string' && (chatId === 'group' || chatId.startsWith(GROUP_PREFIX));
}

const groupMemberStmt = db.prepare('SELECT user_id FROM group_members WHERE group_id = ?');
const groupRoleStmt = db.prepare('SELECT role FROM group_members WHERE group_id = ? AND user_id = ?');

function groupMemberIds(chatId) {
  return groupMemberStmt.all(chatId).map((row) => row.user_id);
}

function groupRole(chatId, uid) {
  return groupRoleStmt.get(chatId, uid)?.role ?? null;
}

function isGroupMember(chatId, uid) {
  return !!groupRoleStmt.get(chatId, uid);
}

function parseChatId(chatId) {
  if (typeof chatId !== 'string') return null;
  if (isGroupChatId(chatId)) return { type: 'group', id: chatId, members: null };
  if (!chatId.startsWith('dm_')) return null;

  const body = chatId.slice(3);
  let members;

  if (body.includes(DM_SEP)) {
    const parts = body.split(DM_SEP);
    if (parts.length !== 2 || !ID_RE.test(parts[0]) || !ID_RE.test(parts[1])) return null;
    members = [parts[0], parts[1]].sort();
  } else {
    members = resolveLegacyDmMembers(body);
    if (!members) return null;
  }

  return { type: 'dm', id: dmChatId(members[0], members[1]), members };
}

function canAccess(uid, chatId) {
  const parsed = parseChatId(chatId);
  if (!parsed) return false;
  // В группе доступ есть только у участника: членство ведётся в group_members.
  if (parsed.type === 'group') return isGroupMember(chatId, uid);
  return parsed.members.includes(uid);
}

function dmPeer(uid, chatId) {
  const parsed = parseChatId(chatId);
  if (!parsed || parsed.type !== 'dm') return null;
  return parsed.members.find((id) => id !== uid) || null;
}

// Файл доступен, если пользователь его загрузил, если он используется как аватар
// (аватары публичны внутри приложения) или если он прикреплён к сообщению в чате,
// к которому у пользователя есть доступ.
function findReadableUpload(uid, fileId) {
  if (typeof fileId !== 'string' || !fileId) return null;
  const upload = db.prepare('SELECT * FROM uploads WHERE id = ?').get(fileId);
  if (!upload) return null;
  if (upload.uploader_id === uid) return upload;

  const isAvatar =
    db.prepare('SELECT 1 FROM users WHERE avatar_id = ? LIMIT 1').get(fileId) ||
    db.prepare('SELECT 1 FROM groups WHERE avatar_id = ? LIMIT 1').get(fileId);
  if (isAvatar) return upload;

  const message = db
    .prepare('SELECT chat_id FROM messages WHERE file_id = ? ORDER BY created_at LIMIT 1')
    .get(fileId);
  if (message && canAccess(uid, message.chat_id)) return upload;

  return null;
}

module.exports = {
  parseChatId,
  dmChatId,
  dmPeer,
  canAccess,
  findReadableUpload,
  isGroupChatId,
  groupMemberIds,
  groupRole,
  isGroupMember,
  DM_SEP,
  GROUP_PREFIX,
};
