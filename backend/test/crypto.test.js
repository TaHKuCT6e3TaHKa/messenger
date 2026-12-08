const { test } = require('node:test');
const assert = require('node:assert/strict');

const { useTempEnv } = require('./support');
useTempEnv('messenger-crypto-');

const crypto = require('../src/crypto');
const { parseChatId, dmChatId, canAccess } = require('../src/chatAccess');

test('текст шифруется и расшифровывается', () => {
  const payload = crypto.encText('привет, мир');
  assert.ok(payload.includes('"d"'));
  assert.ok(!payload.includes('привет'));
  assert.equal(crypto.decText(payload), 'привет, мир');
});

test('повреждённый шифротекст не роняет историю', () => {
  const payload = JSON.parse(crypto.encText('секрет'));
  payload.d = Buffer.from('подмена').toString('base64');
  // с возвратом ошибки через fallback, а не исключением
  assert.equal(crypto.tryDecText(JSON.stringify(payload)), '[не удалось расшифровать]');
  assert.equal(crypto.tryDecText('не json'), '[не удалось расшифровать]');
  assert.equal(crypto.tryDecText(null), null);
});

test('разные сообщения получают разные IV', () => {
  const a = JSON.parse(crypto.encText('один и тот же текст'));
  const b = JSON.parse(crypto.encText('один и тот же текст'));
  assert.notEqual(a.i, b.i);
  assert.notEqual(a.d, b.d);
});

test('подписанная ссылка проверяется и не подделывается', () => {
  const url = crypto.signFileUrl('file123');
  const parsed = new URL(url, 'http://localhost');
  const fileId = parsed.pathname.split('/').pop();
  const exp = parsed.searchParams.get('e');
  const sig = parsed.searchParams.get('s');

  assert.equal(fileId, 'file123');
  assert.ok(crypto.verifyFileSignature(fileId, exp, sig));
  assert.ok(!crypto.verifyFileSignature(fileId, exp, `${sig}x`));
  assert.ok(!crypto.verifyFileSignature('другой-id', exp, sig));
  assert.ok(!crypto.verifyFileSignature(fileId, String(Number(exp) - 10_000_000), sig));
});

test('разбор chatId', () => {
  assert.deepEqual(parseChatId('group'), { type: 'group', id: 'group', members: null });
  assert.equal(parseChatId('dm_'), null);
  assert.equal(parseChatId('dm_abc'), null);
  assert.equal(parseChatId('не чат'), null);
  assert.equal(parseChatId(null), null);
  assert.equal(parseChatId('dm_a_b_c'), null);

  const parsed = parseChatId('dm_zzzzzzzzz_aaaaaaaaa');
  assert.equal(parsed.type, 'dm');
  assert.equal(parsed.members[0], 'aaaaaaaaa');
  // канонический формат — с точкой, потому что «_» есть в алфавите nanoid
  assert.equal(parsed.id, 'dm_aaaaaaaaa.zzzzzzzzz');
  assert.equal(parseChatId('dm_zzzzzzzzz.aaaaaaaaa').id, 'dm_aaaaaaaaa.zzzzzzzzz');
});

test('chatId детерминирован независимо от порядка участников', () => {
  assert.equal(dmChatId('b', 'a'), dmChatId('a', 'b'));
});

test('доступ к чату', () => {
  // Группа: доступ только у участника (членство ведётся в group_members).
  const db = require('../src/db');
  db.prepare(`INSERT OR IGNORE INTO users (id, username, password_hash, display_name, created_at)
              VALUES ('user1', 'user1', 'hash', 'User 1', 1)`).run();
  db.prepare(`INSERT OR IGNORE INTO group_members (group_id, user_id, role, joined_at)
              VALUES ('group', 'user1', 'member', 1)`).run();

  assert.ok(canAccess('user1', 'group'));
  assert.ok(!canAccess('посторонний', 'group'));

  const chatId = dmChatId('user1', 'user2');
  assert.ok(canAccess('user1', chatId));
  assert.ok(canAccess('user2', chatId));
  assert.ok(!canAccess('user3', chatId));
  assert.ok(!canAccess('user1', 'мусор'));
});
