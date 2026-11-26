const jwt = require('jsonwebtoken');
const { JWT_SECRET } = require('../config');
const { verifyFileSignature } = require('../crypto');

function bearerToken(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) return header.slice(7).trim() || null;
  // Оставлено для обратной совместимости: клиент до обновления подставляет токен
  // в URL картинок. Новый клиент использует подписанные ссылки (?e=&s=).
  if (typeof req.query.token === 'string' && req.query.token) return req.query.token;
  return null;
}

function verifyUserToken(token) {
  const payload = jwt.verify(token, JWT_SECRET);
  if (!payload || typeof payload.uid !== 'string') throw new Error('bad payload');
  return { uid: payload.uid, username: payload.username };
}

function authRequired(req, res, next) {
  const token = bearerToken(req);
  if (!token) return res.status(401).json({ error: 'no token' });
  try {
    req.user = verifyUserToken(token);
    return next();
  } catch {
    return res.status(401).json({ error: 'invalid token' });
  }
}

// Пропускает и без авторизации, но различает два способа: JWT или подписанная
// ссылка на файл (?e=<exp>&s=<sig>). Для ссылок req.user не выставляется.
function optionalAuth(req, res, next) {
  const token = bearerToken(req);
  if (token) {
    try {
      req.user = verifyUserToken(token);
      return next();
    } catch {
      return res.status(401).json({ error: 'invalid token' });
    }
  }

  const { e, s } = req.query;
  if (typeof e === 'string' && typeof s === 'string' && verifyFileSignature(req.params.id, e, s)) {
    req.signedFile = req.params.id;
    return next();
  }

  return res.status(401).json({ error: 'no token' });
}

// Роль проверяем по БД, а не по токену: токен живёт 30 дней, а права могут измениться.
function requireAdmin(req, res, next) {
  const row = req.user ? db_adminCheck(req.user.uid) : null;
  if (!row) return res.status(403).json({ error: 'Нужны права администратора' });
  return next();
}

function db_adminCheck(uid) {
  // require ленивый, чтобы не создавать цикл модулей auth <-> db
  const db = require('../db');
  return db.prepare('SELECT 1 AS ok FROM users WHERE id = ? AND is_admin = 1').get(uid);
}

module.exports = { authRequired, optionalAuth, requireAdmin, bearerToken, verifyUserToken };
