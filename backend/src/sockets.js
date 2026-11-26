const jwt = require('jsonwebtoken');
const { nanoid } = require('nanoid');
const db = require('./db');
const { JWT_SECRET } = require('./config');
const { encText, tryDecText } = require('./crypto');
const { publishToUser } = require('./push');
const { canAccess, parseChatId } = require('./chatAccess');
const { addSocket, removeSocket, isOnline } = require('./presence');
const { createSocketLimiter } = require('./middlewares/rateLimit');
const { newMessagePayload, messagePreview } = require('./serialize');

const GROUP_ROOM = 'chat:group';
const MAX_TEXT_LENGTH = 4000;

// Подготовленные запросы: раньше db.prepare() вызывался внутри каждого обработчика.
const stmts = {
  selectSender: db.prepare('SELECT id, display_name, avatar_id FROM users WHERE id = ?'),
  insertMessage: db.prepare(`INSERT INTO messages
    (id, sender_id, chat_id, type, content, file_id, duration, reply_to_id, client_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
  selectByClientId: db.prepare('SELECT id, created_at FROM messages WHERE sender_id = ? AND client_id = ?'),
  selectReply: db.prepare(`SELECT m.chat_id, m.type, m.content, u.display_name AS sender_name
    FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?`),
  touchLastSeen: db.prepare('UPDATE users SET last_seen = ? WHERE id = ?'),
  insertReads: db.prepare(`INSERT OR IGNORE INTO message_reads (message_id, user_id, read_at)
    SELECT id, ?, ? FROM messages WHERE chat_id = ? AND sender_id <> ? AND is_deleted = 0`),
  selectMessage: db.prepare('SELECT * FROM messages WHERE id = ?'),
  softDelete: db.prepare('UPDATE messages SET is_deleted = 1 WHERE id = ?'),
  hideForUser: db.prepare('INSERT OR IGNORE INTO message_deletions (message_id, user_id) VALUES (?, ?)'),
  uploadExists: db.prepare('SELECT 1 AS ok FROM uploads WHERE id = ?'),
  allUserIds: db.prepare('SELECT id FROM users'),
};

function roomFor(uid) {
  return `user:${uid}`;
}

function chatRecipients(chatId, senderUid) {
  const chat = parseChatId(chatId);
  if (!chat) return [];
  if (chat.type === 'group') return stmts.allUserIds.all().map((row) => row.id).filter((id) => id !== senderUid);
  return chat.members.filter((id) => id !== senderUid);
}

function initSockets(io) {
  io.use((socket, next) => {
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error('no token'));
    try {
      const payload = jwt.verify(token, JWT_SECRET);
      if (!payload || typeof payload.uid !== 'string') return next(new Error('bad token'));
      socket.user = { uid: payload.uid, username: payload.username };
      next();
    } catch {
      next(new Error('bad token'));
    }
  });

  io.on('connection', (socket) => {
    const uid = socket.user.uid;
    const allowSend = createSocketLimiter({ windowMs: 5000, max: 15 });

    socket.join(roomFor(uid));
    socket.join(GROUP_ROOM);
    addSocket(uid, socket.id);
    stmts.touchLastSeen.run(Date.now(), uid);
    io.emit('presence', { userId: uid, online: true });

    socket.on('chat:join', (chatId, ack) => {
      // Раньше можно было подписаться на любую комнату по строке.
      if (typeof chatId !== 'string' || !canAccess(uid, chatId)) return ack?.({ error: 'forbidden' });
      socket.join(chatId);
      ack?.({ ok: true });
    });

    socket.on('message:send', (payload, ack) => {
      try {
        if (!allowSend()) return ack?.({ error: 'Слишком часто, подождите пару секунд' });

        const { chatId, type = 'text', text, fileId, replyToId, duration, clientId } = payload || {};
        if (typeof chatId !== 'string' || !canAccess(uid, chatId)) {
          return ack?.({ error: 'Нет доступа к чату' });
        }

        if (type === 'text') {
          if (typeof text !== 'string' || !text.trim() || text.length > MAX_TEXT_LENGTH) {
            return ack?.({ error: 'Некорректный текст' });
          }
        } else if (['image', 'video', 'file', 'audio'].includes(type)) {
          if (typeof fileId !== 'string' || !stmts.uploadExists.get(fileId)) {
            return ack?.({ error: 'Файл не найден' });
          }
        } else {
          return ack?.({ error: 'Некорректный тип сообщения' });
        }

        const sender = stmts.selectSender.get(uid);
        if (!sender) return ack?.({ error: 'Пользователь не найден' });

        // Цитата должна быть из того же чата, иначе через неё можно прочитать
        // расшифрованный текст чужого сообщения.
        let replyTo = null;
        let replyToSafe = null;
        if (replyToId) {
          const reply = stmts.selectReply.get(replyToId);
          if (!reply || reply.chat_id !== chatId) return ack?.({ error: 'Некорректный ответ' });
          replyTo = replyToId;
          replyToSafe = {
            senderName: reply.sender_name,
            text: reply.type === 'text' ? tryDecText(reply.content) : '[Медиа]',
          };
        }

        const id = nanoid();
        const now = Date.now();
        const content = type === 'text' ? encText(text.trim()) : null;
        const safeDuration = Number.isFinite(duration) ? Math.min(Math.max(duration, 0), 3600) : 0;
        const safeClientId = typeof clientId === 'string' && clientId ? clientId.slice(0, 64) : null;

        // Идемпотентность: клиент мог не получить ack (потеря пакета, таймаут) и
        // повторить отправку. Повтор с тем же clientId не создаёт дубликат, а получает
        // подтверждение для уже сохранённого сообщения.
        if (safeClientId) {
          const existing = stmts.selectByClientId.get(uid, safeClientId);
          if (existing) {
            return ack?.({ ok: true, id: existing.id, createdAt: existing.created_at, duplicate: true });
          }
        }

        try {
          stmts.insertMessage.run(id, uid, chatId, type, content, fileId || null, safeDuration, replyTo, safeClientId, now);
        } catch (e) {
          // Гонка двух одновременных повторов: сообщение уже вставил другой запрос.
          if (/UNIQUE/i.test(e.message) && safeClientId) {
            const existing = stmts.selectByClientId.get(uid, safeClientId);
            if (existing) return ack?.({ ok: true, id: existing.id, createdAt: existing.created_at, duplicate: true });
          }
          throw e;
        }

        const message = newMessagePayload({
          id,
          clientId: safeClientId,
          sender,
          chatId,
          type,
          text: text.trim(),
          fileId: fileId || null,
          duration: safeDuration,
          replyToId: replyTo,
          replyTo: replyToSafe,
          createdAt: now,
        });

        const chat = parseChatId(chatId);
        if (chat.type === 'group') {
          io.to(GROUP_ROOM).emit('message:new', message);
        } else {
          io.to(roomFor(uid)).emit('message:new', message);
          const peer = chat.members.find((memberId) => memberId !== uid);
          if (peer) io.to(roomFor(peer)).emit('message:new', message);
        }

        // Ack отправляем сразу после записи и рассылки: если что-то упадёт ниже,
        // клиент не решит, что сообщение не сохранилось.
        ack?.({ ok: true, id, createdAt: now, message });

        // Push: только тем, кто не в приложении, и никогда самому отправителю.
        try {
          const preview = messagePreview(message);
          const title = chat.type === 'group' ? 'Общий чат' : sender.display_name;
          const body = chat.type === 'group' ? `${sender.display_name}: ${preview}` : preview;
          for (const recipient of chatRecipients(chatId, uid)) {
            if (isOnline(recipient)) continue;
            publishToUser(recipient, { title, message: body, click: `messenger://chat/${chatId}` })
              .catch(() => {});
          }
        } catch (e) {
          console.error('[socket message:send] push failed:', e.message);
        }
      } catch (e) {
        console.error('[socket message:send]', e);
        ack?.({ error: 'server error' });
      }
    });

    socket.on('chat:read', (chatId, ack) => {
      try {
        if (typeof chatId !== 'string' || !canAccess(uid, chatId)) return ack?.({ error: 'forbidden' });

        const result = stmts.insertReads.run(uid, Date.now(), chatId, uid);
        if (result.changes > 0) {
          const chat = parseChatId(chatId);
          if (chat.type === 'group') {
            io.to(GROUP_ROOM).emit('messages:read', { chatId, readerId: uid });
          } else {
            const peer = chat.members.find((memberId) => memberId !== uid);
            if (peer) io.to(roomFor(peer)).emit('messages:read', { chatId, readerId: uid });
          }
        }
        ack?.({ ok: true });
      } catch (e) {
        console.error('[socket chat:read]', e);
        ack?.({ error: 'server error' });
      }
    });

    socket.on('message:delete', ({ messageId, forEveryone } = {}, ack) => {
      try {
        if (typeof messageId !== 'string') return ack?.({ error: 'bad id' });
        const message = stmts.selectMessage.get(messageId);
        if (!message || !canAccess(uid, message.chat_id)) return ack?.({ error: 'forbidden' });

        if (forEveryone) {
          // Удалить у всех может только автор.
          if (message.sender_id !== uid) return ack?.({ error: 'forbidden' });
          stmts.softDelete.run(messageId);

          const chat = parseChatId(message.chat_id);
          if (chat.type === 'group') {
            io.to(GROUP_ROOM).emit('message:deleted', { messageId });
          } else {
            for (const memberId of chat.members) {
              io.to(roomFor(memberId)).emit('message:deleted', { messageId });
            }
          }
        } else {
          // Удалить «у себя» может любой участник чата, а не только автор.
          stmts.hideForUser.run(messageId, uid);
          socket.emit('message:deleted', { messageId });
        }
        ack?.({ ok: true });
      } catch (e) {
        console.error('[socket message:delete]', e);
        ack?.({ error: 'server error' });
      }
    });

    socket.on('disconnect', () => {
      const wasLastDevice = removeSocket(uid, socket.id);
      if (!wasLastDevice) return;
      stmts.touchLastSeen.run(Date.now(), uid);
      io.emit('presence', { userId: uid, online: isOnline(uid) });
    });
  });
}

module.exports = { initSockets, isOnline, GROUP_ROOM };
