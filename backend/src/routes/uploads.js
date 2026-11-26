const express = require('express');
const multer = require('multer');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { pipeline } = require('stream/promises');
const { nanoid } = require('nanoid');
const db = require('../db');
const { UPLOADS_DIR, TMP_DIR, MAX_FILE_SIZE } = require('../config');
const { authRequired, optionalAuth } = require('../middlewares/auth');
const { createFileCipher, createFileDecipher, signFileUrl } = require('../crypto');
const { findReadableUpload } = require('../chatAccess');
const { createRateLimiter } = require('../middlewares/rateLimit');

const router = express.Router();
const uploadLimiter = createRateLimiter({ windowMs: 60_000, max: 30, message: 'Слишком много загрузок подряд' });

// Файл сразу пишется на диск: раньше memoryStorage держал в памяти лимит 25 МБ на
// каждую параллельную загрузку плюс вторую копию под шифротекст.
const uploader = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, TMP_DIR),
    filename: (req, file, cb) => cb(null, `${nanoid()}.part`),
  }),
  limits: { fileSize: MAX_FILE_SIZE, files: 1 },
});

const MIME_RE = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i;
const INLINE_SAFE_RE = /^(image\/(png|jpe?g|gif|webp|heic|heif|bmp)|video\/|audio\/|application\/pdf)/i;

function sanitizeMime(mime) {
  return typeof mime === 'string' && MIME_RE.test(mime) ? mime.toLowerCase() : 'application/octet-stream';
}

function toPositiveInt(value) {
  const parsed = parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function contentDisposition(row) {
  const encoded = encodeURIComponent(row.original_name || 'file');
  const safe = (row.original_name || 'file').replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const kind = INLINE_SAFE_RE.test(row.mime_type) ? 'inline' : 'attachment';
  return `${kind}; filename="${safe}"; filename*=UTF-8''${encoded}`;
}

router.post(
  '/',
  authRequired,
  uploadLimiter,
  (req, res, next) => {
    uploader.single('file')(req, res, (err) => {
      if (!err) return next();
      if (err.code === 'LIMIT_FILE_SIZE') {
        const mb = Math.round(MAX_FILE_SIZE / (1024 * 1024));
        return res.status(413).json({ error: `Файл больше ${mb} МБ` });
      }
      return res.status(400).json({ error: 'Не удалось принять файл' });
    });
  },
  async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'нет файла' });

    const id = nanoid();
    const encName = `${id}.enc`;
    const encPath = path.join(UPLOADS_DIR, encName);

    try {
      const { cipher, ivB64, getTagB64 } = createFileCipher();
      // Шифруем потоком: ни исходник, ни шифротекст не поднимаются в память целиком.
      await pipeline(fs.createReadStream(req.file.path), cipher, fs.createWriteStream(encPath));

      const mime = sanitizeMime(req.file.mimetype);
      db.prepare(`INSERT INTO uploads
        (id, uploader_id, original_name, mime_type, size, enc_path, iv, tag, width, height, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(
          id,
          req.user.uid,
          req.file.originalname.slice(0, 255),
          mime,
          req.file.size,
          encName,
          ivB64,
          getTagB64(),
          toPositiveInt(req.body?.width),
          toPositiveInt(req.body?.height),
          Date.now(),
        );

      res.json({
        id,
        name: req.file.originalname,
        mime,
        size: req.file.size,
        url: signFileUrl(id),
      });
    } catch (e) {
      console.error('[uploads] fail:', e.message);
      await fsp.unlink(encPath).catch(() => {});
      res.status(500).json({ error: 'Не удалось сохранить файл' });
    } finally {
      await fsp.unlink(req.file.path).catch(() => {});
    }
  },
);

// Доступ: либо владелец (JWT), либо подписанная ссылка (?e=&s=), либо файл,
// привязанный к чату, к которому у пользователя есть доступ.
router.get('/:id', optionalAuth, async (req, res) => {
  const fileId = req.params.id;
  const row = req.signedFile === fileId
    ? db.prepare('SELECT * FROM uploads WHERE id = ?').get(fileId)
    : findReadableUpload(req.user.uid, fileId);

  if (!row) return res.status(404).json({ error: 'not found' });

  const fullPath = path.join(UPLOADS_DIR, row.enc_path);
  if (!fs.existsSync(fullPath)) return res.status(404).json({ error: 'gone' });

  // Содержимое неизменяемо: id -> один файл навсегда.
  const etag = `"${row.id}"`;
  res.setHeader('ETag', etag);
  res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Type', row.mime_type);
  res.setHeader('Content-Length', String(row.size));
  res.setHeader('Content-Disposition', contentDisposition(row));

  if (req.headers['if-none-match'] === etag) return res.status(304).end();

  try {
    await pipeline(fs.createReadStream(fullPath), createFileDecipher(row.iv, row.tag), res);
  } catch (e) {
    console.error('[uploads] decrypt fail:', e.message);
    if (!res.headersSent) res.status(500).json({ error: 'Не удалось прочитать файл' });
    else res.destroy();
  }
});

module.exports = router;
