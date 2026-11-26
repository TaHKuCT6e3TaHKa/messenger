# Messenger

Небольшой self-hosted мессенджер: мобильное приложение на Expo (React Native) и сервер на Node.js + SQLite + socket.io.
Сообщения и файлы хранятся на сервере в зашифрованном виде (AES-256-GCM), доставка — через WebSocket, уведомления — через ntfy.

## Структура

```
backend/            Express + better-sqlite3 + socket.io
  src/
    app.js          сборка Express-приложения (без запуска сервера)
    server.js       HTTP + socket.io + graceful shutdown
    config.js       чтение и валидация .env (подключается первым)
    db.js           схема, миграции, индексы
    crypto.js       AES-256-GCM: текст, файлы, подписанные ссылки
    chatAccess.js   единая проверка доступа к чатам и файлам
    presence.js     реестр онлайн-пользователей
    serialize.js    единый формат сообщений/профилей для API и сокетов
    migrate.js      миграции данных, требующие кода
    routes/         auth, users, messages, chats, uploads, push
    sockets.js      события реального времени
    middlewares/    auth, rateLimit
  test/             тесты (node:test), запуск: npm test
  scripts/          генерация ключей, инспекция схемы

app/                Expo Router
  app/              экраны: (auth) login/register, (main) chats/contacts/settings, chat/[id], chat/info/[id]
  src/
    api.ts          HTTP-клиент: таймауты, 401, загрузка с прогрессом
    auth.ts         сессия: токен и профиль (кэш в памяти + SecureStore)
    socket.ts       singleton socket.io-соединения
    theme.tsx       палитры и провайдер темы
    format.ts       форматирование дат и размеров
    download.ts     скачивание и системное «Поделиться»
    useKeyboardPadding.ts  отступ под клавиатуру (учитывает resize окна на Android)
    chat/           useChat (история, пагинация, отправка), MessageRow, media, Composer, ImageViewer
```

## Запуск

### Бэкенд

```bash
cd backend
npm install
cp .env.example .env
npm run keys            # напечатает JWT_SECRET и MASTER_KEY — вставьте их в .env
npm run dev             # nodemon, или npm start
```

Обязательные переменные окружения: `JWT_SECRET` и `MASTER_KEY` (64 hex-символа).
Без них сервер не стартует — проверка выполняется до инициализации БД и криптографии.

Полезные команды:

```bash
npm test                # тесты: доступ, криптография, лимиты, API
npm run db:inspect      # таблицы, колонки, счётчики
```

> ⚠️ `MASTER_KEY` шифрует сообщения и файлы. Потеря ключа = потеря данных.
> Смена ключа делает уже сохранённые сообщения и файлы нечитаемыми.

### Приложение

```bash
cd app
npm install
cp .env.example .env    # EXPO_PUBLIC_API_URL — адрес бэкенда
npm run typecheck
npx expo prebuild       # или expo start для dev-клиента
npm run android
```

Для эмулятора Android адрес бэкенда — `http://10.0.2.2:3000`, для реального устройства — LAN-адрес компьютера.
В release-сборке нужен HTTPS: Android блокирует cleartext-HTTP.

## Как устроено

- **Доступ к чатам.** Личный чат имеет вид `dm_<a>.<b>` (точка как разделитель — `_` есть в алфавите nanoid и делал старый формат неоднозначным). Проверка доступа едина для HTTP и сокетов (`chatAccess.canAccess`).
- **Доступ к файлам.** Владелец, участник чата, где файл прикреплён, либо обладатель подписанной ссылки (`?e=<exp>&s=<hmac>`). JWT в URL картинок больше не подставляется.
- **Шифрование.** Тексты и файлы шифруются AES-256-GCM с уникальным IV. Ключ подписи ссылок выводится из `MASTER_KEY` через HMAC с отдельным доменом.
- **Прочтения.** Таблица `message_reads`: «прочитано» — это свойство пары «сообщение × читатель», а не глобальный флаг.
- **Удаление.** «У всех» — только автор; «у себя» — любой участник, через `message_deletions`.
- **Права.** Первый зарегистрированный пользователь становится администратором общего чата и только он может менять название, описание и аватар группы.
- **Лимиты.** Регистрация/вход — 10 запросов в минуту с IP, загрузки — 30 в минуту, сообщения — 15 за 5 секунд на соединение.
- **Push.** Персональный ntfy-топик на пользователя; уведомление уходит только тем, кто не в сети, и никогда самому отправителю.

## API (кратко)

| Метод | Путь | Описание |
| --- | --- | --- |
| POST | `/api/auth/register` | регистрация, возвращает токен и профиль |
| POST | `/api/auth/login` | вход |
| GET | `/api/users` | список пользователей с присутствием |
| GET/PUT | `/api/users/me` | свой профиль; `PUT` частичный |
| GET | `/api/messages/:chatId?limit=&before=` | история с курсорной пагинацией |
| GET | `/api/chats/:chatId/info` | информация о чате, `canEdit` для группы |
| PUT | `/api/chats/group` | изменение группы (только админ) |
| GET | `/api/chats/:chatId/media` | вложения чата |
| POST | `/api/uploads` | загрузка файла (multipart), возвращает подписанный `url` |
| GET | `/api/uploads/:id` | файл; работает по JWT или по подписи |
| POST | `/api/push/register` | привязка ntfy-топика |

События сокета: `message:send` → ack `{ok, id, message}`, `message:new`, `messages:read`, `message:delete`, `message:deleted`, `chat:read`, `chat:join`, `presence`.

## Тесты

```bash
cd backend && npm test
```

Покрыто: шифрование и подделка шифротекста, подписанные ссылки, разбор и доступ к чатам, регресс IDOR (чужой чат и чужой файл), пагинация, удаление «у себя», права администратора, частичное обновление профиля, rate limiting.
