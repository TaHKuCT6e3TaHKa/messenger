// Привязка ntfy-топика к пользователю.
// Клиент генерирует топик локально, присылает сюда; сервер публикует в него.
const express = require('express');
const { nanoid } = require('nanoid');
const db = require('../db');
const { authRequired } = require('../middlewares/auth');
const { NTFY_GROUP_TOPIC } = require('../config');
const { createRateLimiter } = require('../middlewares/rateLimit');

const router = express.Router();
const limiter = createRateLimiter({ windowMs: 60_000, max: 20 });

router.post('/register', authRequired, limiter, (req, res) => {
  const { topic } = req.body || {};
  if (typeof topic !== 'string' || !/^[a-z0-9_-]{8,80}$/i.test(topic)) {
    return res.status(400).json({ error: 'плохой топик' });
  }
  // Одна подписка на пользователя (перезаписываем при переустановке).
  db.prepare('DELETE FROM push_subscriptions WHERE user_id = ?').run(req.user.uid);
  db.prepare(`INSERT INTO push_subscriptions (id, user_id, ntfy_topic, created_at)
              VALUES (?, ?, ?, ?)`)
    .run(nanoid(), req.user.uid, topic, Date.now());
  res.json({ ok: true });
});

// Отдаём клиенту общий групповой топик (чтобы подписаться на ntfy).
router.get('/group-topic', authRequired, (req, res) => {
  res.json({ topic: NTFY_GROUP_TOPIC });
});

// FCM-токен устройства: присылает приложение после запроса разрешения на уведомления.
// Токен один на устройство, но у пользователя их может быть несколько.
router.post('/fcm', authRequired, limiter, (req, res) => {
  const { token } = req.body || {};
  if (typeof token !== 'string' || token.length < 20 || token.length > 4096) {
    return res.status(400).json({ error: 'плохой токен' });
  }
  db.prepare(`INSERT INTO push_tokens (id, user_id, token, platform, created_at)
              VALUES (?, ?, ?, 'android', ?)
              ON CONFLICT(token) DO UPDATE SET
                user_id = excluded.user_id,
                created_at = excluded.created_at`)
    .run(nanoid(), req.user.uid, token, Date.now());
  res.json({ ok: true });
});

module.exports = router;
