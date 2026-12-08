// Push-уведомления: Firebase Cloud Messaging (основной путь) и ntfy (резервный).
// Оба транспорта работают через обычный HTTPS, без внешних SDK на сервере.
const crypto = require('crypto');
const db = require('./db');
const {
  NTFY_URL,
  NTFY_TOKEN,
  NTFY_GROUP_TOPIC,
  FCM_PROJECT_ID,
  FCM_CLIENT_EMAIL,
  FCM_PRIVATE_KEY,
} = require('./config');

const PUSH_TIMEOUT_MS = 5000;

// Все подготовленные запросы — на уровне модуля: prepare() компилирует SQL,
// и делать это на каждое сообщение бессмысленно.
const selectTopics = db.prepare('SELECT ntfy_topic FROM push_subscriptions WHERE user_id = ?');
const selectTokens = db.prepare('SELECT token FROM push_tokens WHERE user_id = ?');
const deleteToken = db.prepare('DELETE FROM push_tokens WHERE token = ?');

const FCM_ENABLED = Boolean(FCM_PROJECT_ID && FCM_CLIENT_EMAIL && FCM_PRIVATE_KEY);

// ---------- ntfy ----------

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
    console.error('[push:ntfy] fail:', e.message);
  }
}

// Кодирует строку в RFC 2047 (Base64) — так кириллица проходит без искажений.
function encodeRFC2047(s) {
  return `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`;
}

async function publishToUserNtfy(userId, payload) {
  if (!NTFY_URL) return;
  const rows = selectTopics.all(userId);
  await Promise.all(rows.map((row) => publish(row.ntfy_topic, payload)));
}

// ---------- Firebase Cloud Messaging ----------

let fcmAuth = { token: null, expiresAt: 0 };

function base64url(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=+$/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

// OAuth2 через service account: подписываем JWT и меняем на access token.
// Кешируем на час, чтобы не ходить в Google на каждое сообщение.
async function getFcmAccessToken() {
  const now = Math.floor(Date.now() / 1000);
  if (fcmAuth.token && fcmAuth.expiresAt - 60 > now) return fcmAuth.token;

  const header = { alg: 'RS256', typ: 'JWT' };
  const claims = {
    iss: FCM_CLIENT_EMAIL,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  };
  const signingInput = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(claims))}`;
  const signature = crypto.createSign('RSA-SHA256').update(signingInput).sign(FCM_PRIVATE_KEY);
  const assertion = `${signingInput}.${base64url(signature)}`;

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }).toString(),
    signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`auth ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  fcmAuth = { token: data.access_token, expiresAt: now + (data.expires_in || 3600) };
  return fcmAuth.token;
}

async function sendFcm(token, { title, message, click, chatId }) {
  const accessToken = await getFcmAccessToken();
  const res = await fetch(
    `https://fcm.googleapis.com/v1/projects/${FCM_PROJECT_ID}/messages:send`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        message: {
          token,
          notification: { title: title || 'Сообщение', body: message || '' },
          data: { chatId: chatId || '', url: click || '' },
          android: {
            priority: 'high',
            notification: { channelId: 'messages', sound: 'default' },
          },
        },
      }),
      signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
    },
  );

  if (res.ok) return;

  const text = await res.text();
  // Токен протух или приложение удалено — вычищаем, чтобы не копить мусор.
  if (res.status === 404 || /UNREGISTERED|INVALID_ARGUMENT/.test(text)) {
    deleteToken.run(token);
    return;
  }
  throw new Error(`send ${res.status}: ${text.slice(0, 200)}`);
}

async function publishToUserFcm(userId, payload) {
  if (!FCM_ENABLED) return;
  const rows = selectTokens.all(userId);
  if (!rows.length) return;
  await Promise.all(
    rows.map((row) =>
      sendFcm(row.token, payload).catch((e) => console.error('[push:fcm]', e.message)),
    ),
  );
}

// ---------- публичный API ----------

async function publishToUser(userId, payload) {
  await Promise.allSettled([
    publishToUserNtfy(userId, payload),
    publishToUserFcm(userId, payload),
  ]);
}

async function publishToGroup(payload) {
  if (NTFY_GROUP_TOPIC) await publish(NTFY_GROUP_TOPIC, payload);
}

module.exports = { publishToUser, publishToGroup, FCM_ENABLED };
