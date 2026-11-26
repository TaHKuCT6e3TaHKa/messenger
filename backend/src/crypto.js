// AES-256-GCM: шифрование текста и файлов + подписанные ссылки на вложения.
//
// Ключ читается из config.js (валидация там же), поэтому модуль нельзя подключать
// раньше, чем config.

const crypto = require('crypto');
const { MASTER_KEY, FILE_URL_TTL_MS } = require('./config');

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
// Домен ключа подписи: нельзя подписывать ссылки тем же ключом, которым шифруем данные.
const URL_KEY = crypto.createHmac('sha256', MASTER_KEY).update('messenger/file-url/v1').digest();
const URL_SIG_VERSION = 'f1';

function encryptBuffer(plain) {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, MASTER_KEY, iv);
  const data = Buffer.concat([cipher.update(plain), cipher.final()]);
  return { data, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64') };
}

function decryptBuffer(data, ivB64, tagB64) {
  const decipher = crypto.createDecipheriv(ALGORITHM, MASTER_KEY, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([decipher.update(data), decipher.final()]);
}

function encText(plain) {
  const { data, iv, tag } = encryptBuffer(Buffer.from(plain, 'utf8'));
  return JSON.stringify({
    d: data.toString('base64'),
    i: iv,
    t: tag,
  });
}

// Бросает исключение при повреждённом шифротексте — вызывающий код должен решать,
// что показать пользователю (см. tryDecText).
function decText(payload) {
  if (!payload) return null;
  const { d, i, t } = JSON.parse(payload);
  return decryptBuffer(Buffer.from(d, 'base64'), i, t).toString('utf8');
}

// Не падает: одно повреждённое сообщение не должно ронять загрузку всей истории.
function tryDecText(payload, fallback = '[не удалось расшифровать]') {
  try {
    return decText(payload);
  } catch {
    return fallback;
  }
}

function createFileCipher() {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, MASTER_KEY, iv);
  return {
    cipher,
    ivB64: iv.toString('base64'),
    getTagB64: () => cipher.getAuthTag().toString('base64'),
  };
}

function createFileDecipher(ivB64, tagB64) {
  const decipher = crypto.createDecipheriv(ALGORITHM, MASTER_KEY, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return decipher;
}

function signFileUrl(fileId, ttlMs = FILE_URL_TTL_MS) {
  const exp = Date.now() + ttlMs;
  const sig = crypto
    .createHmac('sha256', URL_KEY)
    .update(`${URL_SIG_VERSION}:${fileId}:${exp}`)
    .digest('base64url');
  return `/api/uploads/${encodeURIComponent(fileId)}?e=${exp}&s=${sig}`;
}

function verifyFileSignature(fileId, exp, sig) {
  const expiresAt = Number(exp);
  if (!fileId || !sig || !Number.isFinite(expiresAt) || expiresAt < Date.now()) return false;
  const expected = crypto
    .createHmac('sha256', URL_KEY)
    .update(`${URL_SIG_VERSION}:${fileId}:${expiresAt}`)
    .digest('base64url');
  const a = Buffer.from(String(sig));
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = {
  encText,
  decText,
  tryDecText,
  encryptBuffer,
  decryptBuffer,
  createFileCipher,
  createFileDecipher,
  signFileUrl,
  verifyFileSignature,
};
