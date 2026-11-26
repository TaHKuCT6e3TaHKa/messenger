// Отправка уведомлений через self-hosted ntfy.
const db = require('./db');
const { NTFY_URL, NTFY_TOKEN, NTFY_GROUP_TOPIC } = require('./config');

const PUSH_TIMEOUT_MS = 5000;

// Все подготовленные запросы — на уровне модуля: prepare() компилирует SQL,
// и делать это на каждое сообщение бессмысленно.
const selectTopics = db.prepare('SELECT ntfy_topic FROM push_subscriptions WHERE user_id = ?');

async function publish(topic, { title, message, click }) {
  if (!NTFY_URL || !topic) return;
  const headers = {
    // ntfy декодирует RFC 2047 в заголовках, поэтому кириллица не превращается в «?».
    'X-Title': encodeRFC2047(title || 'Сообщение'),
    Priority: 'default',
    Tags: 'speech_balloon',
  };
  if (click) headers.Click = click;
  if (NTFY_TOKEN) headers.Authorization = `Bearer ${NTFY_TOKEN}`;

  try {
    // Без таймаута недоступный ntfy держал промис десятки секунд и тормозил отправку.
    await fetch(`${NTFY_URL}/${encodeURIComponent(topic)}`, {
      method: 'POST',
      headers,
      body: message || '',
      signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
    });
  } catch (e) {
    console.error('[push] fail:', e.message);
  }
}

// Кодирует строку в RFC 2047 (Base64) — так кириллица проходит без искажений.
function encodeRFC2047(s) {
  return `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`;
}

async function publishToUser(userId, payload) {
  const rows = selectTopics.all(userId);
  await Promise.all(rows.map((row) => publish(row.ntfy_topic, payload)));
}

async function publishToGroup(payload) {
  if (NTFY_GROUP_TOPIC) await publish(NTFY_GROUP_TOPIC, payload);
}

module.exports = { publishToUser, publishToGroup };
