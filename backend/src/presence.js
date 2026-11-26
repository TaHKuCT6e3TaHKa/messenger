// Реестр онлайн-пользователей.
// Вынесен из sockets.js отдельным модулем, чтобы не было циклических зависимостей
// (sockets -> push -> sockets) и чтобы push мог не дублировать доставку.

const online = new Map(); // userId -> Set<socketId>

function addSocket(uid, socketId) {
  if (!online.has(uid)) online.set(uid, new Set());
  online.get(uid).add(socketId);
}

function removeSocket(uid, socketId) {
  const set = online.get(uid);
  if (!set) return false;
  set.delete(socketId);
  if (set.size === 0) {
    online.delete(uid);
    return true;
  }
  return false;
}

function isOnline(uid) {
  const set = online.get(uid);
  return !!(set && set.size > 0);
}

function onlineIds() {
  return [...online.keys()];
}

module.exports = { addSocket, removeSocket, isOnline, onlineIds };
