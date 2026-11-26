const express = require('express');
const db = require('../db');
const { authRequired } = require('../middlewares/auth');
const { isOnline } = require('../presence');
const { fileUrl } = require('../serialize');

const router = express.Router();

const LIST_QUERY = `SELECT id, username, display_name, bio, avatar_id, is_admin, last_seen
                    FROM users ORDER BY display_name COLLATE NOCASE`;

function toContact(row) {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    bio: row.bio || '',
    avatarId: row.avatar_id || null,
    avatarUrl: fileUrl(row.avatar_id),
    isAdmin: !!row.is_admin,
    online: isOnline(row.id),
    lastSeen: row.last_seen || 0,
  };
}

router.get('/', authRequired, (req, res) => {
  res.json(db.prepare(LIST_QUERY).all().map(toContact));
});

router.get('/me', authRequired, (req, res) => {
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.uid);
  if (!row) return res.status(404).json({ error: 'Пользователь не найден' });
  res.json(toContact(row));
});

// Частичное обновление профиля: не переданные поля не затираются.
// Раньше PUT всегда записывал avatar_id/bio целиком, и смена имени стирала аватар.
router.put('/me', authRequired, (req, res) => {
  const { displayName, bio, avatarId } = req.body || {};
  const fields = [];
  const values = [];

  if (displayName !== undefined) {
    if (typeof displayName !== 'string' || !displayName.trim()) {
      return res.status(400).json({ error: 'Имя не может быть пустым' });
    }
    fields.push('display_name = ?');
    values.push(displayName.trim().slice(0, 64));
  }

  if (bio !== undefined) {
    if (typeof bio !== 'string') return res.status(400).json({ error: 'Некорректное описание' });
    fields.push('bio = ?');
    values.push(bio.slice(0, 200));
  }

  if (avatarId !== undefined) {
    if (avatarId === null) {
      fields.push('avatar_id = NULL');
    } else if (typeof avatarId === 'string' && avatarId) {
      // Нельзя поставить себе чужой файл в качестве аватара.
      const upload = db.prepare('SELECT uploader_id FROM uploads WHERE id = ?').get(avatarId);
      if (!upload || upload.uploader_id !== req.user.uid) {
        return res.status(400).json({ error: 'Файл аватара не найден' });
      }
      fields.push('avatar_id = ?');
      values.push(avatarId);
    } else {
      return res.status(400).json({ error: 'Некорректный аватар' });
    }
  }

  if (fields.length === 0) return res.status(400).json({ error: 'Нет полей для обновления' });

  values.push(req.user.uid);
  db.prepare(`UPDATE users SET ${fields.join(', ')} WHERE id = ?`).run(...values);

  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.uid);
  res.json(toContact(row));
});

module.exports = router;
