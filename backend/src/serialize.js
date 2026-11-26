// Приведение строк БД к виду, который ждёт клиент.
// Вынесено отдельно, чтобы HTTP-роуты и сокеты не расходились в формате сообщений.

const { signFileUrl, tryDecText } = require('./crypto');

function fileUrl(fileId) {
  return fileId ? signFileUrl(fileId) : null;
}

const MEDIA_LABELS = {
  image: '[фото]',
  video: '[видео]',
  audio: '[голосовое]',
  file: '[файл]',
};

function messagePreview(message) {
  if (message.type === 'text') return message.text || '';
  return MEDIA_LABELS[message.type] || '[вложение]';
}

// Строка из SQL-запроса (см. routes/messages.js) -> объект Message для клиента.
function fromMessageRow(row) {
  return {
    id: row.id,
    // Нужен клиенту, чтобы сверить отправку с историей, если ack потерялся.
    clientId: row.client_id || undefined,
    senderId: row.sender_id,
    senderName: row.sender_name,
    senderAvatarId: row.sender_avatar_id || null,
    senderAvatarUrl: fileUrl(row.sender_avatar_id),
    chatId: row.chat_id,
    type: row.type,
    text: row.type === 'text' ? tryDecText(row.content) : null,
    fileId: row.file_id || null,
    fileUrl: fileUrl(row.file_id),
    fileName: row.file_name || null,
    fileMime: row.file_mime || null,
    fileSize: row.file_size ?? null,
    duration: row.duration || 0,
    replyToId: row.reply_to_id || null,
    // Ссылка на цитату отдаётся только если само сообщение найдено в этом же чате
    // (иначе через replyToId можно было прочитать текст чужой переписки).
    replyTo: row.reply_id
      ? {
          senderName: row.reply_sender_name || '',
          text: row.reply_type === 'text' ? tryDecText(row.reply_content) : '[Медиа]',
        }
      : null,
    status: row.read_by_other ? 'read' : 'sent',
    createdAt: row.created_at,
  };
}

// Свежесозданное сообщение (нужно сразу разослать, без повторного запроса в БД).
function newMessagePayload({ id, clientId, sender, chatId, type, text, fileId, duration, replyToId, replyTo, createdAt }) {
  return {
    id,
    // clientId возвращается отправителю, чтобы клиент заменил оптимистичный пузырь
    // на настоящее сообщение, не создавая дубликат.
    clientId: clientId || null,
    senderId: sender.id,
    senderName: sender.display_name,
    senderAvatarId: sender.avatar_id || null,
    senderAvatarUrl: fileUrl(sender.avatar_id),
    chatId,
    type,
    text: type === 'text' ? text : null,
    fileId: fileId || null,
    fileUrl: fileUrl(fileId),
    fileName: null,
    fileMime: null,
    fileSize: null,
    duration: duration || 0,
    replyToId: replyToId || null,
    replyTo: replyTo || null,
    status: 'sent',
    createdAt,
  };
}

function publicUser(row) {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    bio: row.bio || '',
    avatarId: row.avatar_id || null,
    avatarUrl: fileUrl(row.avatar_id),
    isAdmin: !!row.is_admin,
    lastSeen: row.last_seen || 0,
  };
}

module.exports = { fileUrl, messagePreview, fromMessageRow, newMessagePayload, publicUser };
