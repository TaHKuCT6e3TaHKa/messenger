// Сборка Express-приложения. Отдельно от server.js, чтобы тесты могли поднять
// приложение на случайном порту без запуска socket.io.

// config подключается первым: он валидирует .env до инициализации БД и crypto.
const { CORS_ORIGINS } = require('./config');

const express = require('express');
const cors = require('cors');

const authRoutes = require('./routes/auth');
const usersRoutes = require('./routes/users');
const messagesRoutes = require('./routes/messages');
const uploadsRoutes = require('./routes/uploads');
const pushRoutes = require('./routes/push');
const chatsRoutes = require('./routes/chats');
const searchRoutes = require('./routes/search');
const groupsRoutes = require('./routes/groups');

// Миграция данных (старый формат dm_<a>_<b>) выполняется один раз при старте.
require('./migrate').runMigrations();

const app = express();

app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use(cors({ origin: CORS_ORIGINS }));
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', (req, res) => res.json({ ok: true, time: Date.now() }));

app.use('/api/auth', authRoutes);
app.use('/api/users', usersRoutes);
app.use('/api/messages', messagesRoutes);
app.use('/api/uploads', uploadsRoutes);
app.use('/api/push', pushRoutes);
app.use('/api/chats', chatsRoutes);
app.use('/api/search', searchRoutes);
app.use('/api/groups', groupsRoutes);

// Раньше неизвестный путь отдавал HTML-страницу Express.
app.use((req, res) => res.status(404).json({ error: 'not found' }));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Слишком большой запрос' });
  }
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Некорректный JSON' });
  }
  console.error('[server] unhandled error:', err);
  res.status(500).json({ error: 'server error' });
});

module.exports = app;
