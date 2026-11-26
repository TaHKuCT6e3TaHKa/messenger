// Регрессионные тесты безопасности и API.
// Ключевой сценарий: раньше любой авторизованный пользователь мог прочитать
// список вложений чужого личного чата и скачать сами файлы.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { useTempEnv, makeClient } = require('./support');
const rootDir = useTempEnv('messenger-api-');

const app = require('../src/app');
const db = require('../src/db');
const crypto = require('../src/crypto');
const { dmChatId } = require('../src/chatAccess');

let server;
let api;
let alice;
let bob;
let eve;
let dm;

function insertUpload(id, uploaderId, plain, mime = 'image/png') {
  const encrypted = crypto.encryptBuffer(Buffer.from(plain));
  const encName = `${id}.enc`;
  fs.writeFileSync(path.join(process.env.UPLOADS_DIR, encName), encrypted.data);
  db.prepare(`INSERT INTO uploads
      (id, uploader_id, original_name, mime_type, size, enc_path, iv, tag, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, uploaderId, 'photo.png', mime, Buffer.byteLength(plain), encName, encrypted.iv, encrypted.tag, Date.now());
}

function insertMessage({ id, senderId, chatId, type = 'text', text, fileId, replyToId, createdAt }) {
  db.prepare(`INSERT INTO messages
      (id, sender_id, chat_id, type, content, file_id, reply_to_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, senderId, chatId, type, type === 'text' ? crypto.encText(text) : null,
      fileId || null, replyToId || null, createdAt);
}

before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  api = makeClient(`http://127.0.0.1:${server.address().port}`);

  alice = (await api('/api/auth/register', { method: 'POST', body: { username: 'alice', password: 'secret1', displayName: 'Алиса' } })).body;
  bob = (await api('/api/auth/register', { method: 'POST', body: { username: 'bob', password: 'secret2', displayName: 'Боб' } })).body;
  eve = (await api('/api/auth/register', { method: 'POST', body: { username: 'eve', password: 'secret3', displayName: 'Ева' } })).body;
  dm = dmChatId(alice.user.id, bob.user.id);
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(rootDir, { recursive: true, force: true });
});

test('регистрация возвращает полный профиль', () => {
  assert.ok(alice.token);
  assert.equal(alice.user.displayName, 'Алиса');
  assert.equal(alice.user.bio, '');
  assert.equal(alice.user.avatarId, null);
  assert.equal(typeof alice.user.isAdmin, 'boolean');
});

test('первый зарегистрированный получает права администратора', () => {
  assert.equal(alice.user.isAdmin, true);
  assert.equal(bob.user.isAdmin, false);
});

test('короткий пароль и невалидный логин отклоняются', async () => {
  const short = await api('/api/auth/register', { method: 'POST', body: { username: 'shorty', password: '123' } });
  assert.equal(short.status, 400);

  const badName = await api('/api/auth/register', { method: 'POST', body: { username: 'плохой логин', password: 'secret1' } });
  assert.equal(badName.status, 400);
});

test('повторная регистрация логина даёт 400, а не 500', async () => {
  const again = await api('/api/auth/register', { method: 'POST', body: { username: 'alice', password: 'secret9' } });
  assert.equal(again.status, 400);
  assert.match(again.body.error, /занят/);
});

test('чужой личный чат недоступен: сообщения', async () => {
  insertMessage({ id: 'm-dm-1', senderId: alice.user.id, chatId: dm, text: 'секрет для боба', createdAt: Date.now() });
  const response = await api(`/api/messages/${dm}`, { token: eve.token });
  assert.equal(response.status, 403);
});

test('чужой личный чат недоступен: инфо', async () => {
  const response = await api(`/api/chats/${dm}/info`, { token: eve.token });
  assert.equal(response.status, 403);
});

test('чужой личный чат недоступен: вложения (регресс IDOR)', async () => {
  insertUpload('file-dm-1', alice.user.id, 'картинка-для-боба');
  insertMessage({
    id: 'm-dm-file', senderId: alice.user.id, chatId: dm,
    type: 'image', fileId: 'file-dm-1', createdAt: Date.now() + 1,
  });

  const media = await api(`/api/chats/${dm}/media`, { token: eve.token });
  assert.equal(media.status, 403, 'посторонний не должен видеть список вложений');

  const file = await api('/api/uploads/file-dm-1', { token: eve.token });
  assert.equal(file.status, 404, 'посторонний не должен скачивать файл');

  const info = await api(`/api/chats/${dm}/info`, { token: bob.token });
  assert.equal(info.status, 200);
  assert.equal(info.body.type, 'dm');
});

test('участник чата видит вложения и скачивает файл', async () => {
  const media = await api(`/api/chats/${dm}/media`, { token: bob.token });
  assert.equal(media.status, 200);
  assert.equal(media.body.length, 1);
  assert.ok(media.body[0].fileUrl, 'клиент получает подписанную ссылку');

  const file = await api('/api/uploads/file-dm-1', { token: bob.token });
  assert.equal(file.status, 200);
  assert.equal(file.text, 'картинка-для-боба');
  assert.equal(file.headers.get('x-content-type-options'), 'nosniff');
  assert.match(file.headers.get('cache-control'), /immutable/);
  assert.ok(file.headers.get('etag'));

  const cached = await api('/api/uploads/file-dm-1', { token: bob.token });
  const etag = file.headers.get('etag');
  const conditional = await fetch(`http://127.0.0.1:${server.address().port}/api/uploads/file-dm-1`, {
    headers: { Authorization: `Bearer ${bob.token}`, 'If-None-Match': etag },
  });
  assert.equal(cached.status, 200);
  assert.equal(conditional.status, 304);
});

test('подписанная ссылка работает без JWT, подделка отклоняется', async () => {
  const media = await api(`/api/chats/${dm}/media`, { token: bob.token });
  const signedPath = media.body[0].fileUrl;

  const signed = await api(signedPath);
  assert.equal(signed.status, 200);
  assert.equal(signed.text, 'картинка-для-боба');

  const tampered = await api(`${signedPath.slice(0, -2)}xx`);
  assert.equal(tampered.status, 401);

  const wrongFile = await api(`/api/uploads/другой?e=${new URL(signedPath, 'http://x').searchParams.get('e')}&s=${new URL(signedPath, 'http://x').searchParams.get('s')}`);
  assert.equal(wrongFile.status, 401);
});

test('без авторизации файл не отдаётся', async () => {
  const response = await api('/api/uploads/file-dm-1');
  assert.equal(response.status, 401);
});

test('переименовать общий чат может только администратор', async () => {
  const byEve = await api('/api/chats/group', { method: 'PUT', token: eve.token, body: { name: 'Взлом' } });
  assert.equal(byEve.status, 403);

  const byAlice = await api('/api/chats/group', {
    method: 'PUT', token: alice.token, body: { name: 'Наш чат', description: 'общий' },
  });
  assert.equal(byAlice.status, 200);

  const info = await api('/api/chats/group/info', { token: bob.token });
  assert.equal(info.body.name, 'Наш чат');
  assert.equal(info.body.canEdit, false);

  const infoAdmin = await api('/api/chats/group/info', { token: alice.token });
  assert.equal(infoAdmin.body.canEdit, true);
});

test('смена имени не стирает аватар и описание (регресс)', async () => {
  insertUpload('file-avatar', alice.user.id, 'аватар', 'image/png');
  const updated = await api('/api/users/me', {
    method: 'PUT', token: alice.token, body: { bio: 'привет', avatarId: 'file-avatar' },
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.avatarId, 'file-avatar');

  const renamed = await api('/api/users/me', { method: 'PUT', token: alice.token, body: { displayName: 'Алиса П.' } });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.body.displayName, 'Алиса П.');
  assert.equal(renamed.body.avatarId, 'file-avatar', 'аватар не должен затираться');
  assert.equal(renamed.body.bio, 'привет');
});

test('чужой файл нельзя поставить себе аватаром', async () => {
  const response = await api('/api/users/me', { method: 'PUT', token: bob.token, body: { avatarId: 'file-avatar' } });
  assert.equal(response.status, 400);
});

test('пагинация истории: limit и before', async () => {
  // Заведомо новее всех ранее созданных сообщений, чтобы проверить именно пагинацию
  const base = Date.now() + 60_000;
  for (let i = 1; i <= 5; i++) {
    insertMessage({ id: `page-${i}`, senderId: alice.user.id, chatId: dm, text: `msg ${i}`, createdAt: base + i });
  }

  const lastTwo = await api(`/api/messages/${dm}?limit=2`, { token: bob.token });
  assert.equal(lastTwo.status, 200);
  assert.deepEqual(lastTwo.body.map((m) => m.id), ['page-4', 'page-5']);

  const before = await api(`/api/messages/${dm}?limit=2&before=${base + 5}`, { token: bob.token });
  assert.deepEqual(before.body.map((m) => m.id), ['page-3', 'page-4']);
});

test('сообщение, скрытое «у себя», не видно только этому пользователю', async () => {
  db.prepare('INSERT INTO message_deletions (message_id, user_id) VALUES (?, ?)').run('page-1', bob.user.id);

  const forBob = await api(`/api/messages/${dm}?limit=50`, { token: bob.token });
  assert.ok(!forBob.body.some((m) => m.id === 'page-1'));

  const forAlice = await api(`/api/messages/${dm}?limit=50`, { token: alice.token });
  assert.ok(forAlice.body.some((m) => m.id === 'page-1'));
});

test('цитата из другого чата не раскрывает его текст', async () => {
  insertMessage({
    id: 'm-group-quote', senderId: alice.user.id, chatId: 'group',
    text: 'смотрите', replyToId: 'm-dm-1', createdAt: Date.now() + 10,
  });

  const group = await api('/api/messages/group?limit=50', { token: eve.token });
  const quoted = group.body.find((m) => m.id === 'm-group-quote');
  assert.ok(quoted);
  assert.equal(quoted.replyTo, null, 'цитата из чужого чата должна игнорироваться');
});

test('текст сообщений отдаётся расшифрованным', async () => {
  const response = await api(`/api/messages/${dm}?limit=50`, { token: bob.token });
  const first = response.body.find((m) => m.id === 'm-dm-1');
  assert.equal(first.text, 'секрет для боба');
});

test('неизвестный маршрут отдаёт JSON 404', async () => {
  const response = await api('/api/nope');
  assert.equal(response.status, 404);
  assert.equal(response.body.error, 'not found');
});

test('список пользователей не содержит хешей паролей', async () => {
  const users = await api('/api/users', { token: alice.token });
  assert.equal(users.status, 200);
  for (const user of users.body) {
    assert.equal(user.password_hash, undefined);
    assert.equal(typeof user.avatarUrl !== 'undefined', true);
  }
});
