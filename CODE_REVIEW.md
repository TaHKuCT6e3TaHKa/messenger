# Аудит кода: messenger

Ревью всего проекта: `backend/` (Express + better-sqlite3 + socket.io) и `app/` (Expo Router / React Native, SDK 58).

**Что проверено инструментально:**
- `tsc --noEmit` по `app/` — 0 ошибок; с `--strict` тоже 0 (но `strict` не включён в конфиге, поэтому `.d.ts`-типы всё прощают).
- Версии: expo 58.0.26, react-native 0.88.1, react 19.3.0, typescript 6.0.3, expo-audio 58.0.12.
- `app.json` — список плагинов сверен с исходниками `expo-audio` (в плагине действительно объявляются `RECORD_AUDIO` и `NSMicrophoneUsageDescription`).
- Git: коммитов нет, но в индексе 29 472 файла, из них **29 419 — `node_modules`**; `.gitignore` отсутствует.
- Формулировки про ntfy сверены с docs.ntfy.sh (RFC 2047 в заголовках ntfy поддерживает — это не баг, в отличие от отсутствия таймаута).

---

## 0. Итог в двух словах

Архитектура вменяемая и для пет-проекта хорошая: шифрование на сервере (AES-256-GCM), JWT, socket.io, отдельные слои `api.ts` / `socket.ts` / `auth.ts`, тема через контекст. Основные проблемы не в «красоте», а в трёх местах:

1. **Безопасность** — несколько IDOR (доступ к чужим файлам), отсутствие rate limiting, секреты и `node_modules` в git.
2. **Несколько реальных багов**, которые видно в UI (диктофон не работает в release-сборке, «удалить у себя» не удаляет, потеря сообщений при офлайне, невидимое время в светлой теме).
3. **Производительность** — подготовка SQL-запросов на каждый вызов, буферизация файлов в памяти, отсутствие кэширования изображений, лишние перерисовки в списках.

---

## 1. 🔴 Критично (безопасность и потери данных)

### 1.1 Секреты и `node_modules` в git

`backend/.env` **и** `backend/.env.example` содержат реальные `JWT_SECRET` и `MASTER_KEY` — они одинаковые в обоих файлах, то есть пример никогда не был заменён на плейсхолдер. Также в индексе: `backend/data/messenger.db` (+ `-shm`/`-wal`), 10 файлов из `backend/uploads/`, `app/.env`.

Последствия:
- при любом `git push` в публичный/чужой репозиторий **все сообщения и файлы можно расшифровать** (`MASTER_KEY`);
- токены можно подделать (`JWT_SECRET`), вход в любой аккаунт;
- в истории — переписка и загруженные пользователями файлы;
- первый коммит будет ~29 тысяч файлов и десятки МБ uploads.

Что делать (до первого коммита, истории ещё нет — это дёшево):

```gitignore
# .gitignore (корень)
node_modules/
.env
.env.local
.expo/
dist/
build/
*.log
backend/data/
backend/uploads/
app/android/
app/ios/
```

```powershell
git rm -r --cached backend/node_modules app/node_modules | Out-Null
git reset                                    # снять всё из индекса
git add .gitignore
git add backend/src backend/package.json backend/package-lock.json backend/.env.example
git add app/app app/src app/app.json app/package.json app/package-lock.json app/tsconfig.json
git status --short   # убедиться, что .env/node_modules/db/uploads не попали
```

И отдельно: **сгенерировать новые `JWT_SECRET` и `MASTER_KEY`** (старые считать скомпрометированными), а в `.env.example` оставить пустые значения с комментарием. Учтите: смена `MASTER_KEY` = старые сообщения и файлы расшифровать нельзя.

### 1.2 IDOR: чужие файлы доступны любому авторизованному пользователю

Цепочка из трёх дыр:

1. `backend/src/routes/users.js:8` — `GET /api/users` отдаёт всех пользователей с их `id`.
2. `backend/src/routes/chats.js:70` — `GET /api/chats/:chatId/media` **не проверяет доступ к чату**. `chatId` личного чата предсказуем: `dm_` + два отсортированных id (`chats.tsx:57`). Значит любой пользователь составляет `dm_<a>_<b>` для любой пары и получает список `fileId`.
3. `backend/src/routes/uploads.js:42` — `GET /api/uploads/:id` не проверяет вообще ничего, только валидность JWT. Отдаёт расшифрованный файл.

Итого: перебор пользователей → вычисление `chatId` → список вложений → скачивание чужой переписки в виде фото/видео/файлов. То же для `/:chatId/info` (`chats.js:9`) — там раскрываются bio/username собеседника.

Минимальный фикс — вынести проверку в общий хелпер и использовать везде (сейчас `assertAccess` живёт только в `messages.js:8`, а в `sockets.js:48` продублирован):

```js
// backend/src/chatAccess.js
function parseChatId(chatId) {
  if (chatId === 'group') return { type: 'group', members: null };
  if (typeof chatId === 'string' && chatId.startsWith('dm_')) {
    const ids = chatId.slice(3).split('_');
    if (ids.length === 2 && ids[0] && ids[1]) return { type: 'dm', members: ids };
  }
  return null;
}

function canAccess(uid, chatId) {
  const c = parseChatId(chatId);
  if (!c) return false;
  if (c.type === 'group') return true;      // групповой чат открыт всем
  return c.members.includes(uid);           // ВАЖНО: uid из токена, не из query
}

module.exports = { parseChatId, canAccess };
```

и в `chats.js` / `messages.js` / `sockets.js` начинать обработчик с `if (!canAccess(req.user.uid, chatId)) return res.status(403)...`.

Для `uploads.js`: проверять, что файл вообще привязан к сообщению в чате, доступном пользователю (или является его аватаром):

```js
const row = db.prepare('SELECT * FROM uploads WHERE id = ?').get(req.params.id);
if (!row) return res.status(404).json({ error: 'not found' });
if (row.uploader_id !== req.user.uid) {
  const used = db.prepare(
    `SELECT 1 FROM messages WHERE file_id = ? AND chat_id IN (
       SELECT chat_id FROM messages WHERE sender_id = ? AND chat_id LIKE 'dm_%' AND chat_id LIKE ?
     ) LIMIT 1`
  ).get(req.params.id, req.user.uid, `%${req.user.uid}%`);
  // проще и надёжнее: через таблицу-связку или через canAccess по chat_id сообщения
  if (!used) return res.status(403).json({ error: 'forbidden' });
}
```

(надёжнее всего — нормализованная таблица `chat_members(user_id, chat_id)` вместо разбора строки `chatId`; см. п. 4.6)

### 1.3 `chat:read` без проверки участия + глобальный статус «прочитано»

`backend/src/sockets.js:105`:

```js
socket.on('chat:read', (chatId) => {
  db.prepare("UPDATE messages SET status = 'read' WHERE chat_id = ? AND sender_id != ?").run(chatId, uid);
```

- `chatId` не проверяется на участие — можно пометить прочитанным любой известный чат (мутация чужих данных; вреда мало, но дыра).
- `status` — свойство сообщения, а не пары «сообщение × получатель». В группе первым открывший чат ставит галочки «прочитано» у всех сообщений для всех отправителей. Семантически неверно.
- `chat:join` (`sockets.js:35`) тоже пускает в любую комнату по строке без проверки.

Правильно: таблица `message_reads(message_id, user_id, read_at)` + проверка `canAccess` перед записью; статус «прочитано» считать по «прочитано всеми участниками» (для DM — единственным получателем).

### 1.4 Любой пользователь может переименовать общий чат

`backend/src/routes/chats.js:55` — `PUT /api/chats/group` требует только `authRequired`. Нет ролей/владельца: любой зарегистрированный меняет название, описание и аватар общего чата. Нужна таблица участников с флагом `is_admin` или хотя бы запрет для не-админов.

### 1.5 Нет rate limiting

Ни на `/api/auth/login`, ни на `/api/auth/register`, ни на `/api/uploads`, ни на `message:send`. Это брутфорс пароля (bcryptjs ~100 мс/попытка, но 6 символов подбираются), спам загрузками (по 25 МБ в память, см. п. 3.2) и DoS сокет-сообщениями.

```js
// backend/src/server.js
const rateLimit = require('express-rate-limit');           // npm i express-rate-limit
app.use('/api/auth', rateLimit({ windowMs: 60_000, max: 10, standardHeaders: true }));
app.use('/api/uploads', rateLimit({ windowMs: 60_000, max: 20 }));
```

### 1.6 Токен в query string

`app/app/chat/[id].tsx:39`, `:92`, `:281` — изображения грузятся как `${API_URL}/api/uploads/${fileId}?token=${token}`, потому что URL подставляется в `Image`/`VideoView`. Токен живёт 30 дней и попадает в логи сервера, в кэш, в историю прокси. `middlewares/auth.js:8` специально это поддерживает.

Лучше: короткоживущая подпись вместо JWT.

```js
// backend: GET /api/uploads/:id?exp=...&sig=hmac(secret, id+exp+uid)
const exp = Date.now() + 10 * 60_000;
const sig = crypto.createHmac('sha256', process.env.JWT_SECRET).update(`${id}:${uid}:${exp}`).digest('base64url');
```

Клиент получает такие URL вместе с сообщением. Альтернатива проще: у RN `Image`/`VideoView` поддерживают `source={{ uri, headers: { Authorization } }}`, но `react-native-image-viewing` принимает только `uri` — поэтому подпись в URL практичнее.

### 1.7 Валидация `MASTER_KEY` срабатывает слишком поздно

`backend/src/server.js:9-10` подключает `./sockets` → `./crypto`, а `crypto.js:4` делает `Buffer.from(process.env.MASTER_KEY, 'hex')` **до** проверки на строках 19–22. Если ключ не задан, падение будет `TypeError: The first argument must be of type string...`, а не понятное сообщение. Перенести проверки env в начало файла (или в отдельный `config.js`, который импортируется первым).

### 1.8 Прочее по безопасности (коротко)

- `decText` (`crypto.js:17`) бросает исключение при повреждённом/подменённом шифротексте → весь `GET /api/messages` отдаёт 500. Обернуть в try/catch и возвращать `'[не удалось расшифровать]'`.
- `replyToId` не проверяется на принадлежность тому же чату (`sockets.js:75`): можно процитировать сообщение из другого чата и получить его расшифрованный текст в ответе. Проверять `chat_id` цитируемого сообщения.
- Нет `X-Content-Type-Options: nosniff` и белого списка MIME: загруженный `image/svg+xml` или `text/html` исполняется при открытии по прямой ссылке.
- `uploader_id` не проверяется: `PUT /api/users/me` принимает любой `avatarId`, в том числе чужой upload.
- `.env` приложения содержит `http://192.168.1.9:3000` — в release-сборке Android cleartext-HTTP заблокирован, нужен HTTPS (или `usesCleartextTraffic` для debug).
- Пароль не ограничен сверху: bcrypt обрезает на 72 байтах, поэтому 100-символьный пароль молча превращается в 72-символьный. Добавить `password.length <= 72`.
- Гонка при регистрации (`auth.js:26`): `SELECT` → `INSERT`; при параллельных запросах `UNIQUE` бросит исключение → 500 вместо 400. Ловить `SQLITE_CONSTRAINT_UNIQUE`.

---

## 2. 🟠 Баги, которые видно в приложении

### 2.1 Диктофон не работает в prebuild/release

`app/app.json:26-37` — в `plugins` есть `expo-router`, `expo-secure-store`, `expo-image-picker`, `expo-video`, но **нет `expo-audio`**, а в `android.permissions` нет `RECORD_AUDIO`. Плагин `expo-audio` (проверил `node_modules/expo-audio/plugin/build/withAudio.js`) как раз добавляет `RECORD_AUDIO` и `NSMicrophoneUsageDescription`. В текущей конфигурации запись голосовых на Android/IOS после `expo prebuild` упадёт с отказом в разрешении.

```json
"plugins": [
  "expo-router",
  "expo-secure-store",
  ["expo-image-picker", { "photosPermission": "Доступ к галерее", "cameraPermission": "Доступ к камере" }],
  ["expo-audio", { "microphonePermission": "Доступ к микрофону" }],
  "expo-video"
]
```

### 2.2 «Удалить у себя» для чужих сообщений ничего не делает

`app/app/chat/[id].tsx:448` показывает пункт для любого сообщения, но сервер (`sockets.js:120`) делает `if (!msg || msg.sender_id !== uid) return;` — удалять может только автор. Пользователь видит «удалено», а после перезахода сообщение снова на месте.

Фикс: разрешить не-автору добавлять себя в `deleted_for`, запрет оставить только на `forEveryone`:

```js
socket.on('message:delete', ({ messageId, forEveryone }) => {
  const msg = db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId);
  if (!msg) return;
  if (forEveryone) {
    if (msg.sender_id !== uid) return ack?.({ error: 'forbidden' });
    ...
  } else {
    // удаление только для себя — разрешено любому участнику чата
    if (!canAccess(uid, msg.chat_id)) return;
    ...
  }
});
```

### 2.3 Сообщение молча теряется при офлайне или ошибке сервера

`chat/[id].tsx:217`: `getSocket()?.emit('message:send', {...})` — без ack-колбэка и без проверки `socket.connected`. Если сокет отключён, `emit` уходит в никуда; если сервер вернул `{error}`, он тоже никем не читается. Текст уже очищен (`setText('')`), восстановить нельзя. Плюс нет оптимистичной отрисовки — сообщение появляется только после round-trip.

Минимум — ack + индикатор статуса:

```ts
const s = getSocket();
if (!s?.connected) { Alert.alert('Нет соединения', 'Сообщение не отправлено'); return; }
s.emit('message:send', payload, (res: any) => {
  if (res?.error) { setText(t); Alert.alert('Не отправлено', res.error); }
});
```

Правильнее — локальная очередь (`pending` статус, ретрай при `connect`) и оптимистичный пузырь с `tempId`, который заменяется на серверный `id` по ack.

### 2.4 Настройки затирают `avatarId` и `bio`

`app/app/(main)/settings.tsx:28` отправляет `apiUpdateProfile(name, user?.bio || '', user?.avatarId || null)`. Но `user` сохраняется из ответа `/api/auth/login`, а он (`routes/auth.js:52`) возвращает только `{id, username, displayName}` — без `bio` и `avatarId`. Значит при смене имени на сервер уходит `avatarId: null`, и аватар стирается. Сейчас баг латентный (в UI аватар себе поставить нельзя), но выстрелит сразу, как только появится загрузка аватара.

Фикс: возвращать полный профиль из `/login` и `/register` (`bio`, `avatarId`), а `PUT /me` делать частичным (`COALESCE`): не переданное поле — не трогать.

### 2.5 Время и галочки не читаются в светлой теме

`chat/[id].tsx:360`: `color: isMine ? 'rgba(255,255,255,0.7)' : theme.subText`. В светлой теме `bubbleMine = '#dbeafe'` (светло-голубой) — белый текст на нём практически невидим. То же с иконкой галочки (`rgba(255,255,255,0.7)`). Нужно брать цвет из темы (`theme.bubbleMineText`).

Заодно: хардкод цветов по всему UI (`'#dc2626'`, `'#16a34a'`, `'#3b82f6'`, `'rgba(0,0,0,0.1)'`) — в тёмной теме часть из них выглядит случайно. Все цвета стоит вынести в `theme.tsx` (`danger`, `success`, `ownBubbleText`, `replyBg`, …).

### 2.6 Файлы скачиваются без имени и расширения

`chat/[id].tsx:353` — `downloadAndOpen(item.fileId!, 'document')`, файл сохраняется как `.../document` без расширения, и `Sharing.shareAsync` отдаёт безымянный файл: стороннее приложение не понимает формат. Имя и MIME есть в таблице `uploads`, но `GET /api/messages` их не возвращает.

Фикс: добавить в `messages.js` `JOIN uploads up ON up.id = m.file_id` и поля `fileName`/`fileMime`/`fileSize`, использовать реальное имя в `downloadAndOpen` и показывать его в пузыре (сейчас у любого документа подпись «Документ»).

### 2.7 После записи голосового не сбрасывается аудиорежим

`chat/[id].tsx:251`: `setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true })` вызывается при старте записи и больше никогда. На iOS после этого воспроизведение идёт через разговорный динамик (тихо), а аудиосессия остаётся в режиме записи. Сбрасывать в `stopRecording`:

```ts
await audioRecorder.stop();
await AudioModule.setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
```

### 2.8 Утечка слушателя `presence` (и лишние перезагрузки)

`app/app/(main)/chats.tsx:42-53`:

```ts
useEffect(() => {
  (async () => {
    ...
    if (s) { s.on('presence', onPresence); return () => { s.off('presence', onPresence); }; }
  })();
}, [load]);
```

`return` находится внутри async-функции, а React игнорирует cleanup, возвращённый промисом. Слушатель никогда не снимается → при каждом монтировании/фокусе добавляется новый, и `load()` (2 HTTP-запроса + `registerPushTopic`) вызывается N раз на каждое событие присутствия любого пользователя. То есть шторм запросов при общем чате.

Тот же обработчик — хороший пример оптимизации: на `presence` не нужно перезагружать весь список, достаточно обновить один элемент.

### 2.9 Отступ сверху под статус-бар захардкожен

`chat/[id].tsx:468` и `chat/info/[id].tsx:97`: `paddingTop: Platform.OS === 'android' ? 40 : 16`. На устройствах с вырезом/планшетом/разными статус-барами это неправильно, при этом `useSafeAreaInsets()` в проекте уже используется. Заменить на `paddingTop: insets.top`.

### 2.10 Нет истории — только последние 50 сообщений

`app/src/api.ts:61` не передаёт `limit`, сервер (`messages.js:21`) отдаёт максимум 50, а в `FlatList` нет `onEndReached`. В старом чате добраться до начала переписки невозможно, и это выглядит как потеря истории.

Нужна курсорная пагинация: `GET /api/messages/:chatId?before=<createdAt>&limit=30` (индекс `idx_messages_chat(chat_id, created_at)` уже есть), плюс `onEndReached` и `maintainVisibleContentPosition` у списка.

### 2.11 Мелочи в UI

- `info/[id].tsx`: вкладки «Видео» и «Файлы» показывают только текст «Видео от X» / «Документ от X» — ни превью, ни воспроизведения, ни скачивания.
- `pickAvatar` (`info/[id].tsx:57`) загружает аватар сразу при выборе — если пользователь нажал «Отмена», файл остаётся сиротой (они вообще никогда не чистятся).
- `contacts.tsx:15` глотает ошибки (`.catch(() => [])`) — при недоступном сервере список пустой с надписью «Пока нет других пользователей»; нет pull-to-refresh и загрузки.
- `login.tsx` / `register.tsx`: нет `autoComplete`/`textContentType` (менеджеры паролей не работают), нет `onSubmitEditing`, регистрация не проверяет формат логина локально.
- `index.tsx:19` отдаёт `null` после `replace` — мигание белым.
- `registerPushTopic()` вызывается на каждом фокусе списка чатов, хотя топик не меняется (лишний POST).
- В комментариях остался мусор из процесса разработки: `// <-- НОВАЯ КОЛОНКА`, `// Замените его на этот:`, `// <-- ДОБАВИЛИ ИМПОРТ`, `// <-- Подключаем`, `duration?: number; // <-- Добавили`. Стоит вычистить.

---

## 3. 🟠 Оптимизации бэкенда

### 3.1 Prepared statements в горячем пути

`backend/src/sockets.js` готовит SQL заново на каждое сообщение/событие (`db.prepare(...)` внутри обработчиков, строки 63, 70, 75, 107, 119, 123, 127, 129, 139). better-sqlite3 не кэширует подготовку, поэтому это лишний парсинг+компиляция на каждый чих. Поднять на уровень модуля:

```js
const stmts = {
  insertMessage: db.prepare('INSERT INTO messages (...) VALUES (?,?,?,?,?,?,?,?,?)'),
  selectSender:  db.prepare('SELECT display_name, avatar_id FROM users WHERE id = ?'),
  markRead:      db.prepare("UPDATE messages SET status='read' WHERE chat_id=? AND sender_id!=?"),
  lastSeen:      db.prepare('UPDATE users SET last_seen=? WHERE id=?'),
  ...
};
```

### 3.2 Загрузка файлов: 2× память и блокировка event loop

`uploads.js:16` — `multer.memoryStorage()`, затем `encFileBuffer(buffer)` (ещё одна копия) и `fs.writeFileSync`. При лимите 25 МБ и нескольких параллельных загрузках RSS легко уходит в сотни МБ; `writeFileSync` блокирует цикл событий.

Скачивание (`uploads.js:48`) ещё хуже: `readFileSync` + расшифровка целиком в память + `res.end(plain)` — сервер не может отдавать видео 25 МБ нескольким клиентам.

Вариант: `multer.diskStorage` во временную папку + потоковое шифрование/расшифровка.

```js
// upload
const { createCipheriv, randomBytes } = require('crypto');
const iv = randomBytes(12);
const cipher = createCipheriv('aes-256-gcm', KEY, iv);
const tmp = path.join(UPLOADS_DIR, `${id}.part`);
await pipeline(fs.createReadStream(req.file.path), cipher, fs.createWriteStream(tmp));
const tag = cipher.getAuthTag();

// download
res.setHeader('Content-Type', row.mime_type);
const decipher = createDecipheriv('aes-256-gcm', KEY, Buffer.from(row.iv, 'base64'));
decipher.setAuthTag(Buffer.from(row.tag, 'base64'));
pipeline(fs.createReadStream(full), decipher, res);
```

### 3.3 Нет кэширования изображений — главный источник трафика

`GET /api/uploads/:id` не отдаёт ни `ETag`, ни `Cache-Control`. Содержимое неизменно (id → один файл навсегда), поэтому:

```js
res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
res.setHeader('ETag', `"${row.id}"`);
if (req.headers['if-none-match'] === `"${row.id}"`) return res.status(304).end();
```

Это уберёт повторные скачивания одних и тех же картинок при каждом открытии чата.

Дополнительно: `Image.getSize` в `ImageMessage` (`chat/[id].tsx:42`) — это отдельный HTTP-запрос на каждое изображение только ради пропорций. Проще возвращать `width`/`height` в метаданных загрузки (сохранять при аплоаде) и не тратить запрос.

### 3.4 Push-уведомления

`push.js:20` — `fetch` без таймаута: если ntfy недоступен, промис висит до таймаута ОС (десятки секунд), а `publishToUser` через `Promise.all` ждёт все. Добавить `signal: AbortSignal.timeout(5000)`.

Логика (`sockets.js:89-95`):
- уведомление уходит и тому, кто **онлайн** — дубль к уже пришедшему через сокет сообщению. Проверять `isOnline(uid)` и пропускать;
- в группе push получает и сам отправитель;
- для группы уведомление отправляется всегда, всем — при активном чате это раздражает.

### 3.5 Схема БД

- Нет индексов на `uploads.uploader_id`, `push_subscriptions.user_id`, `messages.reply_to_id` (последний нужен для `LEFT JOIN r ON r.id = m.reply_to_id`).
- `messages.deleted_for` — JSON-массив в строке, а фильтр `m.deleted_for NOT LIKE ?` (`messages.js:34`) сравнивает подстрокой. Работает по счастью: `_` в nanoid — это wildcard в LIKE, так что совпадения возможны теоретически; главное — нет индекса и невозможно нормально удалять. Правильно: таблица `message_deletions(user_id, message_id, PRIMARY KEY(user_id, message_id))`, фильтр `NOT EXISTS`.
- Комментарий `-- <-- НОВАЯ КОЛОНКА` в `db.js:31` ничего не даёт, а **миграции нет**: `CREATE TABLE IF NOT EXISTS` не добавит `duration` в уже существующую БД. Для старой базы сервер просто упадёт на INSERT. Нужен маленький шаг миграции (`PRAGMA table_info` → `ALTER TABLE ... ADD COLUMN`).
- `groups` c единственной строкой `'group'` и полем `members` в ответе, собранным из всех пользователей — заготовка под мультигруппы, которая нигде не используется. Либо делать `chat_members`, либо переименовать в `app_settings`, чтобы не обманывать.
- Стоит добавить `db.pragma('busy_timeout = 5000')` и `db.pragma('synchronous = NORMAL')` (для WAL этого достаточно).

### 3.6 Прочее

- `server.js`: нет обработчика 404 (сейчас HTML), нет graceful shutdown (`server.close()` + `db.close()` по SIGINT/SIGTERM — иначе WAL остаётся грязным).
- `UPLOADS_DIR` вычисляется дважды независимо (`server.js:24` и `uploads.js:12`) — при рассинхроне файлы пишутся в одну папку, а читаются из другой. Один `config.js`.
- `assertAccess` (`messages.js:8`), разбор `chatId` (`sockets.js:48,86,93`, `chats.js:31`) и проверка `dm_` дублируются 5 раз.
- `routes/chats.js:50` отдаёт клиенту `e.message` — утечка внутренних подробностей.

---

## 4. 🟠 Оптимизации клиента

### 4.1 `chats.tsx` перерисовывает всё на каждый рендер

`chats.tsx:66` строит новый массив (`[{id:'group'}, ...contacts.filter(...).map(c => ({...c})]`) прямо в JSX → `FlatList` считает `data` изменившимся и перерисовывает все строки; `renderItem` и `ItemSeparatorComponent` — инлайн-функции, то есть новые объекты каждый раз.

```tsx
const data = useMemo(
  () => [{ id: 'group', isGroup: true } as const,
         ...contacts.filter(c => c.id !== me?.id).map(c => ({ ...c, isGroup: false }))],
  [contacts, me?.id]
);
const renderItem = useCallback(({ item }) => <ChatRow ... />, [...]);
```

и вынести строку в `React.memo`-компонент.

### 4.2 Тема: значение контекста не мемоизировано

`theme.tsx:40` создаёт новый объект `{isDark, theme, toggleTheme}` на каждый рендер провайдера, а `toggleTheme` — новая функция. Плюс `useTheme()` вызывается в 10+ экранах. Обернуть в `useMemo`/`useCallback`. Там же: настройка темы хранится в `SecureStore` (шифрованное хранилище, медленный доступ) — для не-секретной настройки это оверкилл, лучше `AsyncStorage`.

### 4.3 `AudioMessage`: игрок и таймер на каждое сообщение

`chat/[id].tsx:58-86`: каждый компонент создаёт `useAudioPlayer({uri})` (нативный плеер) **сразу при рендере** и держит `setInterval` каждые 500 мс для чтения `player.playing`. В чате с 20 голосовыми — 20 нативных плееров и 20 таймеров, даже если ничего не играет. Плюс полоса прогресса нарисована статично (`width: '40%'`) — она врёт.

Правильно: один плеер на экран (или создание по нажатию), подписка на события вместо polling (`useAudioPlayerStatus`), реальный прогресс из `currentTime / duration`.

### 4.4 `VideoMessage`: плеер на каждое видео

`useVideoPlayer(url)` (`:90`) создаётся для всех видео в списке. Достаточно статичной превьюшки (миниатюра, сгенерированная при загрузке) и создания плеера по нажатию, иначе список из 10 видео съест память.

### 4.5 Пересоздание `PanResponder` на каждый рендер

`chat/[id].tsx:22`: `useRef(PanResponder.create({...}))` — аргумент `useRef` вычисляется **на каждом рендере** (5 функций на строку), хотя сохраняется только первый результат. Для 50 сообщений — 250 лишних замыканий на рендер. Заменить на `useMemo(() => PanResponder.create(...), [])` с колбэками через ref, чтобы не захватывать устаревшие `enabled`/`onSwipe` (сейчас замыкание фиксирует значения первого рендера — скрытая бомба при переиспользовании).

### 4.6 `authHeaders()` дергает `SecureStore` на каждый запрос

`api.ts:4` вызывает `expo-secure-store` (Keystore/Keychain, ~1-5 мс) перед **каждым** HTTP-запросом. Достаточно один раз загрузить токен в память модуля при логине/старте:

```ts
let cachedToken: string | null = null;
export const getToken = async () => cachedToken ?? (cachedToken = await SecureStore.getItemAsync(TOKEN_KEY));
```

Там же напрашивается общий `request()`-хелпер: сейчас обработка ошибок (`r.ok`, `data.error`) скопирована в 8 функциях, нет таймаута, нет обработки 401 (протухший токен на 30 дней оставляет пользователя в состоянии «всё падает», пока он не выйдет вручную). Правильно: `AbortSignal.timeout(15000)` и на 401 — `clearAuth()` + редирект на логин.

### 4.7 Сокет

`src/socket.ts:7`: `connectSocket` сначала `socket.disconnect()`, потом создаёт новый — все подписчики остаются на старом объекте и молча перестают получать события. Вызывается из `chats.tsx:45`, `chat/[id].tsx:188`, `login.tsx:21`, `register.tsx:23` без проверки. Плюс `transports: ['websocket']` отключает fallback на polling (ломается за некоторыми прокси), нет асинхронного получения свежего токена (`auth` — callback поддерживается `socket.io-client`).

### 4.8 Дубли сетевых запросов при фокусе

`chats.tsx:21` `load()` вызывается и по `useFocusEffect`, и по монтированию; внутри — `apiGetUsers` + `apiGetChatInfo('group')` + `registerPushTopic`. При каждом возврате на вкладку — три запроса. `registerPushTopic` нужен только при изменении топика, `apiGetChatInfo('group')` — раз в сессию/по сокет-событию переименования.

---

## 5. 🟢 Структура и качество

- **`chat/[id].tsx` — 482 строки, 20 UI-модалок/состояний в одном компоненте.** Вынести: `useChatMessages(chatId)` (загрузка + сокет-подписки), `useChatSend()` (отправка/загрузка), компоненты `MessageBubble`, `MessageActions`, `AttachSheet`, `Composer`, `AudioMessage`/`VideoMessage` (они уже отдельные — хорошо). Логика `formatDate`/`formatTime` — в `src/utils/format.ts`.
- **Нет тестов вообще.** Для бэкенда самый дешёвый старт — `node:test` + `supertest`: регистрация/логин, доступ к чужому `dm` (это сразу поймает IDOR из п. 1.2), шифрование/расшифровка, лимиты сообщений.
- **`tsconfig.json`**: `compilerOptions: {}` — `strict` выключен, поэтому `strictNullChecks` не работает и `any` никого не смущает (`chat/info/[id].tsx:17` — `useState<any>`). Включить `"strict": true` + добавить скрипты `"typecheck": "tsc --noEmit"`, `"lint": "expo lint"`.
- **Нет ни одного комментария-«зачем»**, зато есть комментарии-«что» и артефакты отладки. Комментарии в `theme.tsx` (верхний) хороши — таких должно быть больше в местах с неочевидной логикой (`deleted_for`, `chat_join`, шифрование).
- **`app.json`**: нет секции `ios` (bundleIdentifier, buildNumber) — iOS-сборка не соберётся без доработки; `permissions` включает `WRITE_EXTERNAL_STORAGE`, который на Android 10+ бессмысленен и отпугивает в Play; нет `expo-audio` (см. 2.1); нет `extra.eas.projectId`.
- **API-слой без типов ответов**: `apiGetChatInfo`/`apiGetChatMedia` возвращают неявный `any`, из-за чего `info.type === 'group'` нигде не проверяется. Описать типы `ChatInfo`, `MediaItem`.
- **Нет `ErrorBoundary`** — любой рендер-краш (например, `item.senderName[0]` при `senderName = undefined`) роняет всё приложение.
- **Документация**: нет README с запуском (backend `.env`, `EXPO_PUBLIC_API_URL`, prebuild, ntfy), нет `app/.env.example`.

---

## 6. Приоритетный план

**Сейчас (безопасность, ~1 вечер):**
1. `.gitignore` + снять `node_modules`/`.env`/db/uploads из индекса (п. 1.1).
2. Сгенерировать новые `JWT_SECRET` и `MASTER_KEY`; плейсхолдеры в `.env.example`.
3. Проверка доступа в `/api/chats/:id/media`, `/api/chats/:id/info`, `/api/uploads/:id`, `chat:read`, `chat:join` (п. 1.2, 1.3).
4. `express-rate-limit` на auth/uploads (п. 1.5).
5. Ограничить `PUT /api/chats/group` (п. 1.4).

**Быстрые победы в UI (~полдня):**
6. `expo-audio` в плагины + `RECORD_AUDIO` (п. 2.1).
7. Цвета времени/галочек из темы (п. 2.5); `insets.top` вместо `40` (п. 2.9).
8. Убрать утечку `presence`-слушателя и шторм `load()` (п. 2.8).
9. Сброс аудиорежима после записи (п. 2.7); ack при отправке сообщения (п. 2.3).
10. «Удалить у себя» для чужих сообщений (п. 2.2); реальные имена файлов (п. 2.6).

**Производительность и качество:**
11. `Cache-Control`/`ETag` + потоковая отдача uploads (п. 3.2, 3.3).
12. Prepared statements, индексы, `message_deletions`, миграция `duration` (п. 3.1, 3.5).
13. Мемоизация в `chats.tsx` и `theme.tsx`, ленивые плееры в аудио/видео (п. 4.1–4.4).
14. Курсорная пагинация истории (п. 2.10).
15. Включить `strict`, разбить `chat/[id].tsx`, добавить скрипты `typecheck`/`test` и первые тесты на доступ к чатам.

---

## Что в проекте сделано хорошо

Чтобы не выглядело как «всё плохо»:

- **Шифрование есть и сделано корректно по примитивам**: AES-256-GCM, случайный IV на операцию, тег проверяется — сообщения и файлы в БД лежат в зашифрованном виде, в том числе имена файлов отдельно от содержимого.
- **Ключи не хардкожены в коде**, читаются из env, сервер отказывается стартовать без них (хоть и поздно, п. 1.7).
- **Проверки ввода на сервере есть**: regex логина, длина пароля, лимит 4000 символов, тип сообщения, размер файла, `chatId` в `message:send`.
- **Слои на клиенте разделены** (`api` / `auth` / `socket` / `theme` / `push`) — не всё в экранах, и это уже лучше большинства пет-проектов.
- **Права на загрузку и использование новых API Expo** (`expo-file-system/legacy`, `useAudioRecorderState`, `useVideoPlayer`) — актуальные, без устаревших `expo-av`.
- **Удаление «у себя» и «у всех» разделено**, мягкое удаление через `is_deleted` — правильный подход к истории.
