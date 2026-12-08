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
    // Общий id для фото, отправленных одним альбомом.
    albumId: row.album_id || undefined,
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
    // Размеры картинки нужны клиенту, чтобы показать её целиком без обрезки
    // и без лишнего сетевого запроса Image.getSize.
    fileWidth: row.file_width ?? null,
    fileHeight: row.file_height ?? null,
    duration: row.duration || 0,
    replyToId: row.reply_to_id || null,
    editedAt: row.edited_at || null,
    // Пересылка: чьё это сообщение изначально.
    forwardFromId: row.forward_from_id || null,
    forwardFromName: row.forward_from_name || null,
    pinnedAt: row.pinned_at || null,
    reactions: [],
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
function newMessagePayload({
  id,
  clientId,
  albumId,
  sender,
  chatId,
  type,
  text,
  fileId,
  file,
  duration,
  replyToId,
  replyTo,
  forwardFromId,
  forwardFromName,
  createdAt,
}) {
  return {
    id,
    // clientId возвращается отправителю, чтобы клиент заменил оптимистичный пузырь
    // на настоящее сообщение, не создавая дубликат.
    clientId: clientId || null,
    albumId: albumId || null,
    senderId: sender.id,
    senderName: sender.display_name,
    senderAvatarId: sender.avatar_id || null,
    senderAvatarUrl: fileUrl(sender.avatar_id),
    chatId,
    type,
    text: type === 'text' ? text : null,
    fileId: fileId || null,
    fileUrl: fileUrl(fileId),
    fileName: file?.original_name ?? null,
    fileMime: file?.mime_type ?? null,
    fileSize: file?.size ?? null,
    fileWidth: file?.width ?? null,
    fileHeight: file?.height ?? null,
    duration: duration || 0,
    replyToId: replyToId || null,
    editedAt: null,
    forwardFromId: forwardFromId || null,
    forwardFromName: forwardFromName || null,
    pinnedAt: null,
    reactions: [],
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
