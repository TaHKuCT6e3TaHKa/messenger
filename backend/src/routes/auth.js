const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { nanoid } = require('nanoid');
const db = require('../db');
const { JWT_SECRET, TOKEN_TTL } = require('../config');
const { createRateLimiter } = require('../middlewares/rateLimit');
const { REGISTRATION_OPEN } = require('../config');
const { publicUser } = require('../serialize');

const router = express.Router();

// Два лимита: по IP (за туннелем все запросы приходят с 127.0.0.1, поэтому общий
// порог выше) и по логину — он и защищает от перебора конкретного аккаунта.
const authIpLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 60,
  message: 'Слишком много попыток входа, попробуйте через минуту',
});
const authUserLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 10,
  message: 'Слишком много попыток входа, попробуйте через минуту',
  keyFn: (req) => `user:${String(req.body?.username || '').toLowerCase()}`,
});

const USERNAME_RE = /^[a-zA-Z0-9_]{3,32}$/;
const PASSWORD_MIN = 6;
// bcrypt обрезает вход на 72 байтах, поэтому длиннее просто нет смысла принимать.
const PASSWORD_MAX = 72;

// Хеш-пустышка: сравнение с ним занимает столько же времени, сколько с настоящим,
// и по задержке нельзя определить, существует ли логин.
const DUMMY_HASH = bcrypt.hashSync('no-such-user-password', 10);

function signToken(user) {
  return jwt.sign({ uid: user.id, username: user.username }, JWT_SECRET, { expiresIn: TOKEN_TTL });
}

function validateCredentials(username, password) {
  if (typeof username !== 'string' || !USERNAME_RE.test(username)) {
    return 'username: 3-32 символа, латиница/цифры/_';
  }
  if (typeof password !== 'string' || password.length < PASSWORD_MIN) {
    return `пароль минимум ${PASSWORD_MIN} символов`;
  }
  if (password.length > PASSWORD_MAX) {
    return `пароль не длиннее ${PASSWORD_MAX} символов`;
  }
  return null;
}

router.post('/register', authIpLimiter, authUserLimiter, async (req, res) => {
  if (!REGISTRATION_OPEN) return res.status(403).json({ error: 'Регистрация закрыта' });
  const { username, password, displayName } = req.body || {};
  const error = validateCredentials(username, password);
  if (error) return res.status(400).json({ error });

  const uname = username.toLowerCase();
  const name = (typeof displayName === 'string' && displayName.trim() ? displayName.trim() : username).slice(0, 64);
  const id = nanoid();
  const hash = await bcrypt.hash(password, 10);

  try {
    // Первый зарегистрированный становится администратором общего чата.
    const isFirstUser = db.prepare('SELECT COUNT(*) AS total FROM users').get().total === 0;
    db.prepare(`INSERT INTO users (id, username, password_hash, display_name, is_admin, created_at)
                VALUES (?, ?, ?, ?, ?, ?)`)
      .run(id, uname, hash, name, isFirstUser ? 1 : 0, Date.now());

    // Новый пользователь сразу участник общего чата.
    db.prepare(`INSERT OR IGNORE INTO group_members (group_id, user_id, role, joined_at)
                VALUES ('group', ?, ?, ?)`)
      .run(id, isFirstUser ? 'admin' : 'member', Date.now());
  } catch (e) {
    // Раньше гонка двух регистраций давала 500 вместо понятного 400.
    if (/UNIQUE/i.test(e.message)) return res.status(400).json({ error: 'логин занят' });
    throw e;
  }

  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  res.json({ token: signToken(user), user: publicUser(user) });
});

router.post('/login', authIpLimiter, authUserLimiter, async (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
    return res.status(400).json({ error: 'нужны логин и пароль' });
  }

  const row = db.prepare('SELECT * FROM users WHERE username = ?').get(username.toLowerCase());
  const ok = await bcrypt.compare(password, row ? row.password_hash : DUMMY_HASH);
  if (!row || !ok) return res.status(400).json({ error: 'неверные данные' });

  db.prepare('UPDATE users SET last_seen = ? WHERE id = ?').run(Date.now(), row.id);
  const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(row.id);
  res.json({ token: signToken(fresh), user: publicUser(fresh) });
});

module.exports = router;
