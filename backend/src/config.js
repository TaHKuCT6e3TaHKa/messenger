// Единая точка чтения и валидации окружения.
//
// Модуль должен подключаться ПЕРВЫМ (см. src/app.js): раньше, чем db.js и crypto.js,
// иначе при отсутствии ключей пользователь увидит «TypeError: The first argument must
// be of type string» из недр Buffer вместо понятной ошибки конфигурации.

const path = require('path');
const fs = require('fs');

require('dotenv').config();

function fail(message) {
  throw new Error(`[config] ${message}`);
}

function readString(name, fallback = '') {
  return (process.env[name] || fallback).trim();
}

function readHexKey(name) {
  const value = readString(name);
  if (!value) fail(`${name} is required in .env`);
  if (!/^[0-9a-fA-F]{64}$/.test(value)) {
    fail(`${name} must be 64 hex chars (32 bytes), got ${value.length} chars`);
  }
  return Buffer.from(value, 'hex');
}

function readInt(name, fallback) {
  const raw = readString(name);
  if (!raw) return fallback;
  const value = parseInt(raw, 10);
  if (!Number.isFinite(value) || value <= 0) fail(`${name} must be a positive integer`);
  return value;
}

function resolveDir(name, fallback) {
  const raw = readString(name);
  return raw ? path.resolve(raw) : fallback;
}

const JWT_SECRET = readString('JWT_SECRET') || fail('JWT_SECRET is required in .env');
const MASTER_KEY = readHexKey('MASTER_KEY');

const DATA_DIR = resolveDir('DATA_DIR', path.join(__dirname, '..', 'data'));
const UPLOADS_DIR = resolveDir('UPLOADS_DIR', path.join(__dirname, '..', 'uploads'));
const TMP_DIR = path.join(UPLOADS_DIR, '.tmp');
for (const dir of [DATA_DIR, UPLOADS_DIR, TMP_DIR]) fs.mkdirSync(dir, { recursive: true });

const CORS_ORIGIN = readString('CORS_ORIGIN', '*') || '*';

module.exports = {
  JWT_SECRET,
  MASTER_KEY,
  DATA_DIR,
  UPLOADS_DIR,
  TMP_DIR,
  PORT: readInt('PORT', 3000),
  MAX_FILE_SIZE: readInt('MAX_FILE_SIZE', 25 * 1024 * 1024),
  TOKEN_TTL: readString('TOKEN_TTL', '30d') || '30d',
  // Время жизни подписанных ссылок на файлы (не JWT, отдельная подпись).
  FILE_URL_TTL_MS: readInt('FILE_URL_TTL_MS', 7 * 24 * 60 * 60 * 1000),
  CORS_ORIGIN,
  CORS_ORIGINS: CORS_ORIGIN === '*' ? '*' : CORS_ORIGIN.split(',').map((s) => s.trim()).filter(Boolean),
  NTFY_URL: readString('NTFY_URL').replace(/\/+$/, ''),
  NTFY_TOKEN: readString('NTFY_TOKEN'),
  NTFY_GROUP_TOPIC: readString('NTFY_GROUP_TOPIC'),
  // Firebase Cloud Messaging: push без отдельного приложения на телефоне.
  FCM_PROJECT_ID: readString('FCM_PROJECT_ID'),
  FCM_CLIENT_EMAIL: readString('FCM_CLIENT_EMAIL'),
  // Приватный ключ service account; в .env хранится одной строкой с \n.
  FCM_PRIVATE_KEY: readString('FCM_PRIVATE_KEY').replace(/\\n/g, '\n'),
  IS_PROD: readString('NODE_ENV') === 'production',
  // Регистрацию можно закрыть после того, как все участники создали аккаунты.
  REGISTRATION_OPEN: !['0', 'false', 'no'].includes(readString('REGISTRATION_OPEN', '1').toLowerCase()),
};
