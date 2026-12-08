# Деплой мессенджера на хостинг

## Короткий вердикт по reg.ru

| Продукт reg.ru | Подходит? | Почему |
| --- | --- | --- |
| Виртуальный (shared) хостинг | ❌ нет | Нет root и долгоживущего процесса: backend — это постоянно работающий Node.js с WebSocket (socket.io). Shared-хостинг рассчитан на PHP/CGI, порты и демоны там не контролируются, WebSocket обычно не работает |
| VPS (KVM) с root | ✅ да | Полный контроль: Node.js, systemd, nginx, HTTPS, WebSocket, постоянный диск под SQLite и загрузки |
| Облачный сервер / выделенный | ✅ да, с запасом | То же, что VPS, но дороже; для 5–50 человек избыточно |

Вывод: **нужен VPS reg.ru (не виртуальный хостинг)**. Статический сайт из `medic` может спокойно жить на shared-хостинге дальше — мессенджеру нужен отдельный сервер (или поддомен на том же VPS).

## Что именно требует наш backend

| Требование | Значение | Откуда |
| --- | --- | --- |
| Node.js | 20 или 22 LTS | `AbortSignal.timeout`, `fetch`, ESM-совместимость |
| Постоянный процесс | да | socket.io, in-memory presence и rate limit |
| Постоянный диск | да | SQLite (WAL) + `uploads/` |
| Открытые порты | 80, 443 | HTTPS и Let's Encrypt |
| WebSocket | обязателен | `transports: ['websocket']` на клиенте |
| Сборка нативных модулей | `better-sqlite3` | нужен `build-essential python3` (обычно хватает prebuilt-бинарника) |
| Один экземпляр | да | SQLite и состояние в памяти: без кластера и балансировки |

**Ориентир по размеру (на 5–50 человек):** 1–2 vCPU, 1–2 ГБ RAM, 20–30 ГБ NVMe, Ubuntu 24.04.
Процесс занимает 120–200 МБ RAM, диск: система ~3 ГБ, `node_modules` ~300 МБ, загрузки — по факту (фото сжимаются до ~1–3 МБ, лимит файла 25 МБ). Тарифы и цены смотрите в личном кабинете reg.ru — они меняются, я их не фиксирую.

## Шаги

### 1. DNS и сервер

1. Создать VPS: Ubuntu 24.04, SSH-ключ, 1–2 ГБ RAM.
2. В DNS добавить `A`-запись: `api.example.com → <IP VPS>`. Дождаться распространения.

### 2. Базовая настройка сервера

Быстрый путь: скопировать `deploy/bootstrap.sh` на сервер и запустить от root:

```bash
scp deploy/bootstrap.sh root@<IP>:/root/
ssh root@<IP> 'bash /root/bootstrap.sh api.virtual-farm.ru'
```

Скрипт ставит nginx, certbot, Node.js 22, создаёт пользователя `messenger`, каталоги `/opt/messenger` и `/var/lib/messenger`, включает firewall и печатает следующие шаги. Ниже — то же самое вручную.

Ubuntu 26.04 LTS подойдёт; если NodeSource ещё не поддерживает релиз, скрипт поставит Node из репозитория Ubuntu (нужна версия 20+). Если хочется минимум сюрпризов — выбирайте 24.04 LTS.

```bash
adduser --disabled-password --gecos "" messenger
usermod -aG sudo messenger
# вход по ключу, пароль root отключить в /etc/ssh/sshd_config

apt update && apt upgrade -y
apt install -y nginx certbot python3-certbot-nginx git curl sqlite3 ufw build-essential python3
ufw allow OpenSSH && ufw allow 'Nginx Full' && ufw --force enable

# Node.js 22 LTS
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt install -y nodejs
node -v   # ожидается v22.x
```

### 3. Каталоги и код

```bash
mkdir -p /opt/messenger /var/lib/messenger/uploads
chown -R messenger:messenger /opt/messenger /var/lib/messenger

# вариант: rsync с локальной машины
rsync -av --exclude node_modules --exclude 'backend/data' --exclude 'backend/uploads' \
  ./messenger/ messenger@<IP>:/opt/messenger/

cd /opt/messenger/backend
npm ci --omit=dev
```

### 4. `.env` для продакшена

```bash
cd /opt/messenger/backend
npm run keys            # напечатает JWT_SECRET и MASTER_KEY — вставьте ниже
cp .env.example .env
nano .env
```

```ini
NODE_ENV=production
PORT=3000
JWT_SECRET=<64 hex>
MASTER_KEY=<64 hex>
TOKEN_TTL=30d
FILE_URL_TTL_MS=604800000
CORS_ORIGIN=https://api.example.com
DATA_DIR=/var/lib/messenger
UPLOADS_DIR=/var/lib/messenger/uploads
MAX_FILE_SIZE=26214400
# ntfy можно поднять на этом же сервере и указать адрес:
NTFY_URL=
NTFY_TOKEN=
NTFY_GROUP_TOPIC=
```

Права: `chown messenger:messenger .env && chmod 600 .env`.

### 5. systemd

```bash
cp /opt/messenger/deploy/messenger.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now messenger
systemctl status messenger
curl -s http://127.0.0.1:3000/api/health   # {"ok":true,...}
```

### 6. nginx и HTTPS

```bash
cp /opt/messenger/deploy/nginx.conf /etc/nginx/sites-available/messenger
# заменить api.example.com на свой домен
ln -s /etc/nginx/sites-available/messenger /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx

certbot --nginx -d api.example.com --redirect
```

Проверки после выпуска сертификата:

```bash
curl https://api.example.com/api/health
# WebSocket: в браузере не проверить, но приложение должно подключиться
journalctl -u messenger -f
```

### 7. Сборка приложения

```bash
cd app
# адрес API на момент сборки
echo 'EXPO_PUBLIC_API_URL=https://api.example.com' > .env
npx expo prebuild --clean
npm run android          # или eas build -p android --profile production
```

Важно: в release-сборке Android блокирует обычный HTTP, поэтому только HTTPS.
Адрес API вшивается в бандл — после смены домена нужна пересборка.

### 8. Бэкапы

```bash
cp /opt/messenger/deploy/backup.sh /usr/local/bin/messenger-backup
chmod +x /usr/local/bin/messenger-backup
sudo -u messenger /usr/local/bin/messenger-backup
# в cron у messenger:
# 0 3 * * * /usr/local/bin/messenger-backup
```

`backup.sh` делает консистентный снимок базы (`sqlite3 .backup`) и архив загрузок, хранит 7 дней.
Раз в месяц проверяйте восстановление: распаковать архив и запустить сервер на копии.

### 9. Обновления

```bash
cd /opt/messenger
rsync -av --exclude node_modules --exclude 'backend/data' --exclude 'backend/uploads' ./ messenger@<IP>:/opt/messenger/
cd /opt/messenger/backend && npm ci --omit=dev
systemctl restart messenger
```

Миграции применяются автоматически при старте (`db.js`), отдельные команды не нужны.
Перед обновлением полезно сделать бэкап.

## Если у вас уже есть shared-хостинг reg.ru («Хост-0»)

Типичная картина: ispmanager, 13 ГБ, PHP и MySQL, сайт вроде `virtual-farm.ru`, в меню нет раздела Node.js.
Такой тариф **годится для статического сайта**, но не для backend:

- нет долгоживущего процесса — Node-сервер будет убит;
- нельзя открыть порт наружу (nginx общий, свои `location` не настроить);
- WebSocket через общий nginx не работает;
- SSH-«Shell-клиент», если он есть, не даёт держать демон и слушать порт.

Оставить его под статический сайт — правильное решение. Мессенджеру нужен VPS, при этом домен можно не переносить: в панели reg.ru добавляется `A`-запись `api.virtual-farm.ru → <IP VPS>`, и HTTPS выпускается уже на VPS.

## Вариант без VPS: сервер на своём ноутбуке (Windows)

Это рабочий сценарий для нескольких человек. Выбирайте по тому, нужен ли доступ вне домашней сети.

### A. Только дома (локальная сеть) — 0 ₽

1. На ноутбуке запустить backend: `cd backend && npm start`.
2. Узнать IP: `ipconfig` → «IPv4-адрес» (например, `192.168.1.9`).
3. Разрешить порт в брандмауэре (от администратора):
   ```powershell
   New-NetFirewallRule -DisplayName "Messenger 3000" -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow
   ```
4. В `app/.env` указать `EXPO_PUBLIC_API_URL=http://192.168.1.9:3000` и пересобрать приложение.

Работает только пока телефон в той же Wi-Fi сети. Важно: release-сборка Android блокирует обычный HTTP, поэтому для LAN используйте **debug**-сборку (`npx expo run:android`) либо туннель из пункта B.

### B. Доступ извне через Cloudflare Tunnel — 0 ₽

Не нужен ни белый IP, ни проброс портов; HTTPS и WebSocket работают.

```powershell
winget install Cloudflare.cloudflared
cloudflared tunnel --url http://localhost:3000
```

Команда выдаст адрес вида `https://random-words.trycloudflare.com` — его и указывайте в `EXPO_PUBLIC_API_URL`. Минусы: адрес меняется при каждом перезапуске (для постоянного нужен свой домен и именованный туннель), Cloudflare видит трафик, и ноутбук должен быть включён.

### C. Tailscale Funnel — 0 ₽ (публичный стабильный адрес)

`tailscale serve` даёт доступ только внутри твоей сети Tailscale (все участники ставят клиент). `tailscale funnel` публикует сервис в интернет по стабильному адресу — ставить Tailscale друзьям не нужно.

**Что нужно:** аккаунт Tailscale (бесплатный), Tailscale 1.38.3+, включённые MagicDNS и HTTPS-сертификаты. CLI при первом запуске сам предложит включить Funnel, выпустит сертификат и добавит разрешение в policy-файл.

```powershell
# 1. установка и вход
winget install tailscale.tailscale
tailscale up

# 2. backend на ноутбуке (в отдельном окне)
cd backend
npm start

# 3. публикация — PowerShell от администратора
tailscale funnel --bg 3000
```

Вывод покажет адрес:

```
Available on the internet:
https://<имя-ноутбука>.<твоя-сеть>.ts.net
|-- / proxy http://127.0.0.1:3000
```

Проверка извне (с телефона по мобильному интернету или с другого устройства):

```powershell
curl https://<имя-ноутбука>.<твоя-сеть>.ts.net/api/health
```

Дальше в `app/.env`:

```ini
EXPO_PUBLIC_API_URL=https://<имя-ноутбука>.<твоя-сеть>.ts.net
```

и пересборка: `npx expo prebuild --clean && npm run android`.

**Управление:**

```powershell
tailscale funnel status     # что опубликовано
tailscale funnel reset      # снять публикацию
tailscale funnel --bg 3000  # снова опубликовать
```

**Ограничения Funnel (из документации):**

- только имена в домене твоей сети `*.ts.net`, свой домен подключить нельзя;
- только порты `443`, `8443`, `10000` (для `3000` публикуется на 443 автоматически);
- только TLS — обычный HTTP не обслуживается;
- неконфигурируемые лимиты полосы: это для личного использования, а не для десятков активных пользователей;
- тот же порт нельзя одновременно держать в `serve` и `funnel` — побеждает последняя команда;
- публичный DNS может обновляться до 10 минут;
- Funnel в статусе beta.

**Важно для нашего backend:** TLS завершается на твоём устройстве, relay-серверы Tailscale трафик не расшифровывают — содержимое переписки им недоступно. Но публичный адрес виден интернету, поэтому после создания аккаунтов друзей закройте регистрацию: в `backend/.env` поставьте `REGISTRATION_OPEN=0` и перезапустите backend. Ссылку на туннель не публикуйте.

**Автозапуск на Windows:**

- Tailscale уже работает службой и поднимается после перезагрузки; `--bg`-публикация сохраняется.
- backend повесьте на Планировщик задач или NSSM (см. раздел выше), иначе после перезагрузки туннель будет вести в никуда.
- в настройках питания: «при закрытии крышки — ничего», сон от сети выключить.

### Что учесть с ноутбуком

- **Сон и закрытая крышка.** Настройте «при закрытии крышки — ничего», отключите сон от сети, иначе мессенджер «пропадает».
- **Автозапуск.** Держать терминал открытым неудобно: запускайте backend через Планировщик задач Windows или NSSM как службу.
- **Электричество.** Ноутбук 30–60 Вт при работе 24/7 — это 20–40 кВт·ч в месяц (порядка 200–400 ₽). Raspberry Pi (~5 Вт) в разы дешевле.
- **Домашний интернет.** Скорость отдачи влияет на отправку фото и видео; при обрыве связи сообщения копятся, но пропущенные push-уведомления не придут.
- **Безопасность.** Не пробрасывайте порт 3000 напрямую в интернет — только туннель. Ключи `JWT_SECRET`/`MASTER_KEY` держите в `.env` с правами на чтение только владельцу.
- **Доступность 24/7.** Если ноутбук нужен для работы или учёбы, мессенджер будет недоступен в это время.

### Дешёвая альтернатива VPS

Конфигурация на 1176 ₽/мес была с запасом. Этого проекта хватит и на VPS за 250–500 ₽/мес: 1 vCPU, **1 ГБ RAM**, 10–15 ГБ SSD. На 1 ГБ собирать `better-sqlite3` теснее, но работать будет; при желании добавьте swap 1 ГБ.

## Статус проверки транспорта (28.11.2026)

Пробовали поднять публичный адрес с ноутбука, чтобы не платить за VPS. Итоги:

| Транспорт | Результат | Подробности |
| --- | --- | --- |
| Tailscale Funnel | ❌ не заработал | Funnel включён (`Funnel on`), но публичная DNS-запись `komputer.tail0e0fee.ts.net` не создаётся (NXDOMAIN через DoH), `tailscale cert` падает с `500 invalid domain ... must be one of [это же имя]`. HTTPS-сертификаты и MagicDNS в сети включены, перелогин узла не помог |
| Cloudflare Tunnel (http2) | ❌ не заработал | Pre-checks PASS (DNS, QUIC, TCP, API), но регистрация туннеля рвётся: `Lost connection with the edge` → `connection with edge closed` через ~20 с |
| Cloudflare Tunnel (quic) | ❌ не заработал | `Register tunnel error from server side: context deadline exceeded` через ~5 с |
| Cloudflare с мобильной сети | ❌ то же самое | Значит дело не в домашнем провайдере, а в машине/направлении Cloudflare |
| Белый IP + Caddy | ⏸ отложено | Нужен статический IP и открытые входящие 80/443 — уточнить у провайдера |
| VPS за 250–400 ₽/мес | ⏸ отложено до появления бюджета | Готовый план — раздел «Шаги» выше |

Вывод: бесплатные туннели в этом окружении не проходят, нужен VPS или белый IP. Когда появится VPS — вернуться к разделу «Шаги»: код уже готов, `deploy/` содержит nginx, systemd, бэкапы и bootstrap-скрипт. Не забыть после развёртывания:

- `npm run keys` для `JWT_SECRET` и `MASTER_KEY`;
- `CORS_ORIGIN=https://<домен>`;
- `REGISTRATION_OPEN=0` после создания аккаунтов;
- собрать APK с `EXPO_PUBLIC_API_URL=https://<домен>`;
- проверить WebSocket (доставка сообщений) и загрузку фото.

Скрипты, оставшиеся от попыток (можно удалить, если не нужны): `deploy/start-laptop.ps1`, `deploy/start-laptop.cmd`, `deploy/start-cloudflare.ps1`, `deploy/start-cloudflare.cmd`.

## Push-уведомления (Firebase Cloud Messaging)

Приложение получает push без установки отдельного клиента: `expo-notifications` регистрирует FCM-токен устройства, сервер отправляет сообщение через FCM HTTP v1.

### Firebase

1. В Firebase Console создай Android-приложение с пакетом **`com.pavel.messenger`** (именно этот пакет указан в `app/app.json`; чужой пакет даст ошибку `No matching client found for package name`).
2. Скачай `google-services.json`.
3. В CI конфиг передаётся секретом: GitHub → Settings → Secrets and variables → Actions → `GOOGLE_SERVICES_JSON` (вставить содержимое файла). В репозиторий файл не коммитится — `.gitignore`.
4. Для сервера: Project settings → Service accounts → **Generate new private key**. Из JSON нужны `project_id`, `client_email`, `private_key`.

### Сервер

В `backend/.env`:

```ini
FCM_PROJECT_ID=messengerapp-xxxxx
FCM_CLIENT_EMAIL=firebase-adminsdk-xxxxx@messengerapp-xxxxx.iam.gserviceaccount.com
FCM_PRIVATE_KEY=-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n
```

`FCM_PRIVATE_KEY` — одной строкой, переводы строк заменены на `\n` (конфиг сам развернёт их обратно). Перезапустить backend.

### Как работает

- приложение при входе и открытии чатов запрашивает разрешение на уведомления, получает FCM-токен и отправляет его на `POST /api/push/fcm` (таблица `push_tokens`, у пользователя может быть несколько устройств);
- при новом сообщении сервер проверяет: получатель **не онлайн** и чат **не замьючен** — тогда отправляет FCM-сообщение с `chatId` в `data`;
- тап по уведомлению открывает нужный чат, в том числе при холодном старте (`getLastNotificationResponseAsync`);
- протухшие токены (`UNREGISTERED`, `INVALID_ARGUMENT`) удаляются автоматически.

### Проверка

1. Установить APK, войти, разрешить уведомления.
2. Свернуть приложение (именно свернуть, не «остановить» — после `force-stop` Android не доставляет FCM).
3. Подождать ~60–90 секунд, пока сервер снимет presence.
4. Отправить сообщение с другого аккаунта — уведомление должно появиться в шторке.

## Вариант: старый телефон на Termux (0 ₽)

Подойдёт любой телефон с Android 7+ и 2 ГБ RAM; Redmi Note 10s (Helio G95, 6 ГБ) — с большим запасом. Потребление 2–3 Вт против 30–60 Вт у ноутбука.

**Что это даёт:** всегда включённый хост дома, не занимает ноутбук, бесплатно.
**Чего это не даёт:** публичного адреса. Телефон в той же NAT-сети, что и ноутбук, поэтому друзьям вне дома всё равно нужен туннель или белый IP.

Проверено на Redmi Note 10s (Android 13, MIUI 14): **туннель с телефона поднимается там, где Windows-сборка падала** — работает `cloudflared` из репозитория Termux (сборка под Android/arm64, [build.sh](https://github.com/termux/termux-packages/blob/master/packages/cloudflared/build.sh)).

### Порядок установки

1. Termux **с F-Droid** (версия из Play Store устарела): https://f-droid.org/packages/com.termux/
2. Скопировать проект в `~/messenger` — git clone, scp, Syncthing или `adb push` архива в `/sdcard/Download` и распаковка: `tar -xzf /sdcard/Download/messenger.tgz -C ~/messenger`.
3. Установка и запуск:

```bash
bash ~/messenger/deploy/termux-setup.sh
bash ~/messenger/deploy/termux-start.sh
bash ~/messenger/deploy/termux-tunnel.sh
```

4. Сторож — держит backend и туннель, делает бэкап раз в 6 часов:

```bash
nohup bash ~/messenger/deploy/termux-keepalive.sh >/dev/null 2>&1 &
```

Признак жизни: `/sdcard/Download/keepalive.heartbeat` обновляется каждые 30 секунд. Бэкапы — в `/sdcard/Download/messenger-backups/`.

5. Автозапуск после перезагрузки: приложение **Termux:Boot** (F-Droid) и скрипт `deploy/termux-boot.sh`, скопированный в `~/.termux/boot/start.sh`.

### Грабли, на которые мы наступили

- **Стороннее зеркало Termux** может отдавать рассинхронизированные `libc++`/`openssl`: `node` и `curl` падают с `CANNOT LINK EXECUTABLE ... cannot locate symbol`. Лечится официальным зеркалом `packages-cf.termux.dev` и `apt full-upgrade`.
- **`npm rebuild --build-from-source` в npm 12 больше не существует** — сборка вызывается напрямую: `node $PREFIX/lib/node_modules/npm/node_modules/node-gyp/bin/node-gyp.js rebuild --release --nodedir=$PREFIX`.
- **`ps -A` в Android показывает только имя процесса** (`node`, `bash`) без аргументов — поэтому сторож проверяет PID-файлы, а не `grep` по командной строке, иначе плодит дубли.
- **`pkill -f keepalive.sh` убивает и собственный launcher**, если в его имени есть та же подстрока. Ищите по полному пути: `pkill -f "bash $HOME/keepalive.sh"`.
- **`input text` через adb не переживает `&`, `>` и кавычки** — длинные команды кладите скриптом на `/sdcard/Download` и запускайте `bash /sdcard/Download/script.sh`.

### Скрипты в репозитории

- `deploy/termux-setup.sh` — пакеты, сборка `better-sqlite3`, `.env` с ключами;
- `deploy/termux-start.sh` — запуск backend в фоне;
- `deploy/termux-tunnel.sh` — публичный адрес через Cloudflare;
- `deploy/termux-keepalive.sh` — сторож + бэкапы;
- `deploy/termux-boot.sh` — автозапуск с Termux:Boot.

### Что обязательно настроить на телефоне

- **Отключить оптимизацию батареи для Termux**: Настройки → Приложения → Termux → Батарея → «Без ограничений»; в MIUI ещё «Автозапуск» → разрешить.
- **Android 12+ убивает фоновые процессы** (phantom process killer). Одноразово с компьютера по ADB:
  ```bash
  adb shell settings put global settings_enable_monitor_phantom_procs false
  ```
- **Питание 24/7**: телефон будет постоянно заряжен — батарея деградирует. Если есть «Защита батареи» (ограничение заряда 80 %), включите.
- **Бэкапы**: `deploy/backup.sh` на телефоне не запустится (это Linux-скрипт, но Termux его выполнит). Проще периодически копировать `backend/data` и `backend/uploads` на компьютер через `scp` или Syncthing.
- **Доступ по локальной сети**: `http://<ip-телефона>:3000`. Для release-APK нужен HTTPS, поэтому по LAN тестируйте debug-сборкой.

### Ограничения

- Нет ИБП: пропало электричество — мессенджер недоступен.
- Android может убить процесс при нехватке памяти; лечится настройками выше, но 100 % гарантии нет.
- Flash-память изнашивается от постоянной записи SQLite — для маленькой компании не критично.
- Телефон без SIM работает по Wi-Fi нормально; для туннеля Wi-Fi обязателен.

## Чего не делать

- Не ставить мессенджер на shared-хостинг «с Node.js»: даже если Node запускается, WebSocket и долгоживущий демон там не гарантируются.
- Не запускать в нескольких экземплярах/кластере: SQLite и состояние в памяти рассчитаны на один процесс.
- Не оставлять `JWT_SECRET`/`MASTER_KEY` из примера и не терять `MASTER_KEY` — без него не расшифровать сообщения и файлы.
- Не открывать 3000 наружу: наружу только 443, приложение слушает `127.0.0.1` через nginx.

## Проверочный чек-лист после деплоя

- [ ] `https://api.example.com/api/health` отвечает `{"ok":true}`
- [ ] В приложении проходит регистрация и вход
- [ ] Сообщения доставляются мгновенно (значит WebSocket прошёл через nginx)
- [ ] Фото загружается и открывается целиком
- [ ] «Печатает…», прочтения и реакции работают
- [ ] Группа создаётся, приглашение открывается по ссылке
- [ ] `systemctl restart messenger` не ломает историю (WAL и миграции в порядке)
- [ ] Бэкап создаётся и восстанавливается на копии
