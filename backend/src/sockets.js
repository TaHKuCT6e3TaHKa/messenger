const jwt = require('jsonwebtoken');
const { nanoid } = require('nanoid');
const db = require('./db');
const { JWT_SECRET } = require('./config');
const { encText, tryDecText } = require('./crypto');
const { publishToUser } = require('./push');
const { canAccess, parseChatId, isGroupChatId, groupMemberIds } = require('./chatAccess');
const { addSocket, removeSocket, isOnline } = require('./presence');
const { createSocketLimiter } = require('./middlewares/rateLimit');
const { newMessagePayload, messagePreview } = require('./serialize');
const { reactionsForMessage } = require('./reactions');

const GROUP_ROOM = 'chat:group';
const MAX_TEXT_LENGTH = 4000;

// Подготовленные запросы: раньше db.prepare() вызывался внутри каждого обработчика.
const stmts = {
  selectSender: db.prepare('SELECT id, display_name, avatar_id FROM users WHERE id = ?'),
  insertMessage: db.prepare(`INSERT INTO messages
    (id, sender_id, chat_id, type, content, file_id, duration, reply_to_id, client_id, album_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
  selectByClientId: db.prepare('SELECT id, created_at FROM messages WHERE sender_id = ? AND client_id = ?'),
  selectReply: db.prepare(`SELECT m.chat_id, m.type, m.content, u.display_name AS sender_name
    FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?`),
  touchLastSeen: db.prepare('UPDATE users SET last_seen = ? WHERE id = ?'),
  insertReads: db.prepare(`INSERT OR IGNORE INTO message_reads (message_id, user_id, read_at)
    SELECT id, ?, ? FROM messages WHERE chat_id = ? AND sender_id <> ? AND is_deleted = 0`),
  selectMessage: db.prepare('SELECT * FROM messages WHERE id = ?'),
  softDelete: db.prepare('UPDATE messages SET is_deleted = 1 WHERE id = ?'),
  hideForUser: db.prepare('INSERT OR IGNORE INTO message_deletions (message_id, user_id) VALUES (?, ?)'),
  updateText: db.prepare('UPDATE messages SET content = ?, edited_at = ? WHERE id = ?'),
  setForward: db.prepare('UPDATE messages SET forward_from_id = ?, forward_from_name = ? WHERE id = ?'),
  setPinned: db.prepare('UPDATE messages SET pinned_at = ? WHERE id = ?'),
  insertReaction: db.prepare(
    'INSERT OR IGNORE INTO message_reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)',
  ),
  deleteReaction: db.prepare(
    'DELETE FROM message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?',
  ),
  hasReaction: db.prepare(
    'SELECT 1 AS ok FROM message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?',
  ),
  uploadExists: db.prepare('SELECT 1 AS ok FROM uploads WHERE id = ?'),
  selectUpload: db.prepare('SELECT original_name, mime_type, size, width, height FROM uploads WHERE id = ?'),
  allUserIds: db.prepare('SELECT id FROM users'),
  selectGroup: db.prepare('SELECT name FROM groups WHERE id = ?'),
  isMuted: db.prepare('SELECT 1 AS ok FROM chat_settings WHERE user_id = ? AND chat_id = ? AND muted = 1'),
};

function roomFor(uid) {
  return `user:${uid}`;
}

// Все участники чата: у группы — участники из group_members, у личного — двое.
function chatMemberIds(chatId) {
  if (isGroupChatId(chatId)) return groupMemberIds(chatId);
  const chat = parseChatId(chatId);
  return chat && chat.type === 'dm' ? chat.members.slice() : [];
}

// Рассылка по личным комнатам: так сообщение получают все устройства участников,
// а не только сокеты, подписанные на комнату чата.
function emitToChat(io, chatId, event, payload) {
  for (const memberId of chatMemberIds(chatId)) {
    io.to(roomFor(memberId)).emit(event, payload);
  }
}

function emitToOthers(io, chatId, event, payload, exceptUid) {
  for (const memberId of chatMemberIds(chatId)) {
    if (memberId === exceptUid) continue;
    io.to(roomFor(memberId)).emit(event, payload);
  }
}

function chatRecipients(chatId, senderUid) {
  return chatMemberIds(chatId).filter((id) => id !== senderUid);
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

        const {
          chatId,
          type: requestedType = 'text',
          text,
          fileId,
          replyToId,
          duration,
          clientId,
          albumId,
          forwardOf,
        } = payload || {};
        if (typeof chatId !== 'string' || !canAccess(uid, chatId)) {
          return ack?.({ error: 'Нет доступа к чату' });
        }

        // Пересылка: копируем содержимое оригинала, а не присланные клиентом данные,
        // иначе можно переслать любой текст от чужого имени.
        let type = requestedType;
        let forwardFromId = null;
        let forwardFromName = null;
        let copiedContent = null;
        let effectiveText = text;
        let effectiveFileId = fileId;
        let effectiveDuration = duration;

        if (typeof forwardOf === 'string' && forwardOf) {
          const original = stmts.selectMessage.get(forwardOf);
          if (!original || original.is_deleted || !canAccess(uid, original.chat_id)) {
            return ack?.({ error: 'Нельзя переслать это сообщение' });
          }
          const originalSender = stmts.selectSender.get(original.sender_id);
          type = original.type;
          effectiveFileId = original.file_id;
          effectiveDuration = original.duration;
          forwardFromId = original.sender_id;
          forwardFromName = originalSender?.display_name ?? 'Пользователь';
          if (original.type === 'text') {
            copiedContent = original.content;
            effectiveText = tryDecText(original.content);
          }
        }

        // Для медиа сразу подтягиваем метаданные файла: имя, тип и размеры картинки
        // нужны получателю в realtime-сообщении, иначе они появлялись только после
        // перезагрузки истории.
        let uploadRow = null;
        if (type === 'text') {
          if (typeof effectiveText !== 'string' || !effectiveText.trim() || effectiveText.length > MAX_TEXT_LENGTH) {
            return ack?.({ error: 'Некорректный текст' });
          }
        } else if (['image', 'video', 'file', 'audio'].includes(type)) {
          uploadRow = typeof effectiveFileId === 'string' ? stmts.selectUpload.get(effectiveFileId) : null;
          if (!uploadRow) {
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
        // Для медиа text не передаётся вовсе: раньше здесь вызывался text.trim(),
        // сообщение успевало записаться в БД, а обработчик падал до рассылки и ack —
        // клиент показывал ошибку отправки.
        const textValue = typeof effectiveText === 'string' ? effectiveText.trim() : null;
        // При пересылке переиспользуем уже зашифрованный оригинал.
        const content = type === 'text' ? (copiedContent ?? encText(textValue)) : null;
        const safeDuration = Number.isFinite(effectiveDuration)
          ? Math.min(Math.max(effectiveDuration, 0), 3600)
          : 0;
        const safeClientId = typeof clientId === 'string' && clientId ? clientId.slice(0, 64) : null;
        const safeAlbumId = typeof albumId === 'string' && albumId ? albumId.slice(0, 64) : null;

        // Идемпотентность: клиент мог не получить ack (потеря пакета, таймаут) и
        // повторить отправку. Повтор с тем же clientId не создаёт дубликат, а получает
        // подтверждение для уже сохранённого сообщения.
        if (safeClientId) {
          const existing = stmts.selectByClientId.get(uid, safeClientId);
          if (existing) {
            return ack?.({ ok: true, id: existing.id, createdAt: existing.created_at, duplicate: true });
          }
        }

        // Payload собираем до вставки: если что-то сломается, сообщение не останется
        // в БД без рассылки.
        const message = newMessagePayload({
          id,
          clientId: safeClientId,
          albumId: safeAlbumId,
          sender,
          chatId,
          type,
          text: textValue,
          fileId: effectiveFileId || null,
          file: uploadRow,
          duration: safeDuration,
          replyToId: replyTo,
          replyTo: replyToSafe,
          forwardFromId,
          forwardFromName,
          createdAt: now,
        });

        try {
          stmts.insertMessage.run(id, uid, chatId, type, content, effectiveFileId || null, safeDuration, replyTo, safeClientId, safeAlbumId, now);
          if (forwardFromId) {
            stmts.setForward.run(forwardFromId, forwardFromName, id);
          }
        } catch (e) {
          // Гонка двух одновременных повторов: сообщение уже вставил другой запрос.
          if (/UNIQUE/i.test(e.message) && safeClientId) {
            const existing = stmts.selectByClientId.get(uid, safeClientId);
            if (existing) return ack?.({ ok: true, id: existing.id, createdAt: existing.created_at, duplicate: true });
          }
          throw e;
        }

        const chat = parseChatId(chatId);
        emitToChat(io, chatId, 'message:new', message);

        // Ack отправляем сразу после записи и рассылки: если что-то упадёт ниже,
        // клиент не решит, что сообщение не сохранилось.
        ack?.({ ok: true, id, createdAt: now, message });

        // Push: только тем, кто не в приложении, и никогда самому отправителю.
        try {
          const preview = messagePreview(message);
          const title = chat.type === 'group' ? stmts.selectGroup.get(chatId)?.name || 'Группа' : sender.display_name;
          const body = chat.type === 'group' ? `${sender.display_name}: ${preview}` : preview;
          for (const recipient of chatRecipients(chatId, uid)) {
            if (isOnline(recipient)) continue;
            // Уведомления отключены для этого чата — не шлём.
            if (stmts.isMuted.get(recipient, chatId)) continue;
            publishToUser(recipient, {
              title,
              message: body,
              click: `messenger://chat/${chatId}`,
              chatId,
            }).catch(() => {});
          }
        } catch (e) {
          console.error('[socket message:send] push failed:', e.message);
        }
      } catch (e) {
        console.error('[socket message:send]', e);
        ack?.({ error: 'server error' });
      }
    });

    // Индикатор набора текста: событие только пересылается, состояние не хранится.
    // Клиент присылает typing: true с дебаунсом и typing: false, когда закончил.
    const allowTyping = createSocketLimiter({ windowMs: 1000, max: 3 });

    socket.on('typing', (payload, ack) => {
      try {
        const { chatId, typing } = payload || {};
        if (typeof chatId !== 'string' || !canAccess(uid, chatId)) return ack?.({ error: 'forbidden' });
        if (!allowTyping()) return ack?.({ ok: true, throttled: true });

        const sender = stmts.selectSender.get(uid);
        const event = { chatId, userId: uid, name: sender?.display_name || '', typing: !!typing };

        emitToOthers(io, chatId, 'typing', event, uid);
        ack?.({ ok: true });
      } catch (e) {
        console.error('[socket typing]', e);
        ack?.({ error: 'server error' });
      }
    });

    socket.on('chat:read', (chatId, ack) => {
      try {
        if (typeof chatId !== 'string' || !canAccess(uid, chatId)) return ack?.({ error: 'forbidden' });

        const result = stmts.insertReads.run(uid, Date.now(), chatId, uid);
        if (result.changes > 0) {
          emitToOthers(io, chatId, 'messages:read', { chatId, readerId: uid }, uid);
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

          emitToChat(io, message.chat_id, 'message:deleted', { messageId });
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

    socket.on('message:edit', ({ messageId, text } = {}, ack) => {
      try {
        if (typeof messageId !== 'string' || typeof text !== 'string') {
          return ack?.({ error: 'bad request' });
        }
        const value = text.trim();
        if (!value) return ack?.({ error: 'Пустое сообщение' });
        if (value.length > MAX_TEXT_LENGTH) return ack?.({ error: 'Слишком длинный текст' });

        const message = stmts.selectMessage.get(messageId);
        if (!message || message.is_deleted) return ack?.({ error: 'Сообщение не найдено' });
        if (!canAccess(uid, message.chat_id)) return ack?.({ error: 'forbidden' });
        if (message.sender_id !== uid) return ack?.({ error: 'Можно редактировать только свои сообщения' });
        if (message.type !== 'text') return ack?.({ error: 'Можно редактировать только текст' });

        const now = Date.now();
        stmts.updateText.run(encText(value), now, messageId);
        emitToChat(io, message.chat_id, 'message:edited', {
          messageId,
          chatId: message.chat_id,
          text: value,
          editedAt: now,
        });
        ack?.({ ok: true, editedAt: now });
      } catch (e) {
        console.error('[socket message:edit]', e);
        ack?.({ error: 'server error' });
      }
    });

    socket.on('message:react', ({ messageId, emoji } = {}, ack) => {
      try {
        if (typeof messageId !== 'string' || typeof emoji !== 'string') {
          return ack?.({ error: 'bad request' });
        }
        const value = emoji.trim();
        if (!value || value.length > 16) return ack?.({ error: 'Некорректная реакция' });

        const message = stmts.selectMessage.get(messageId);
        if (!message || message.is_deleted || !canAccess(uid, message.chat_id)) {
          return ack?.({ error: 'Сообщение не найдено' });
        }

        if (stmts.hasReaction.get(messageId, uid, value)) {
          stmts.deleteReaction.run(messageId, uid, value);
        } else {
          stmts.insertReaction.run(messageId, uid, value, Date.now());
        }

        // Отправляем персонально: «моя ли реакция» у каждого своя.
        for (const memberId of chatMemberIds(message.chat_id)) {
          io.to(roomFor(memberId)).emit('message:reaction', {
            messageId,
            chatId: message.chat_id,
            reactions: reactionsForMessage(memberId, messageId),
          });
        }
        ack?.({ ok: true });
      } catch (e) {
        console.error('[socket message:react]', e);
        ack?.({ error: 'server error' });
      }
    });

    socket.on('message:pin', ({ messageId, pinned } = {}, ack) => {
      try {
        if (typeof messageId !== 'string') return ack?.({ error: 'bad id' });
        const message = stmts.selectMessage.get(messageId);
        if (!message || message.is_deleted) return ack?.({ error: 'Сообщение не найдено' });
        if (!canAccess(uid, message.chat_id)) return ack?.({ error: 'forbidden' });

        const pinnedAt = pinned ? Date.now() : null;
        stmts.setPinned.run(pinnedAt, messageId);
        emitToChat(io, message.chat_id, 'message:pinned', {
          messageId,
          chatId: message.chat_id,
          pinned: !!pinned,
          pinnedAt,
        });
        ack?.({ ok: true, pinnedAt });
      } catch (e) {
        console.error('[socket message:pin]', e);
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
