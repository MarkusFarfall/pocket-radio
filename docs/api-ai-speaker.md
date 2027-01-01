# API Pocket Radio v1 для голосового ассистента (AI Speaker)

Server-to-server REST API: JSON, UTF-8. Один код (`server/v1/`) работает на Cloudflare Pages
(`functions/api/v1/[[path]].ts`) и Vercel (`api/v1/index.ts` + rewrite в `vercel.json`).

**Рекомендуемый базовый URL — Cloudflare:** `https://pocket-radio.markow39.online`.
Замер прокси `/api/stream` (1 января 2027): Vercel обрывает поток ровно на 300 с, Cloudflare держал все 330 с замера.

```bash
export BASE=https://pocket-radio.markow39.online
```

## Аутентификация

Облачный аккаунт Supabase. Данные читаются только с JWT пользователя (RLS), `service_role` не используется и отклоняется.

| Эндпоинт | Тело | Ответ |
| --- | --- | --- |
| `POST /api/v1/auth/login` | `{"login" \| "email": "...", "password": "..."}` | токены и `user` |
| `POST /api/v1/auth/refresh` | `{"refresh_token": "..."}` | новая пара токенов |

```bash
curl -s $BASE/api/v1/auth/login -H 'Content-Type: application/json' \
  -d "{\"login\":\"$POCKET_RADIO_LOGIN\",\"password\":\"$POCKET_RADIO_PASSWORD\"}"
```
```json
{"access_token":"eyJ…","refresh_token":"…","token_type":"bearer","expires_in":3600,"expires_at":1798839000,
 "user":{"id":"8c1f…","login":"valera","display_name":"Валера","avatar":"radio"}}
```

Все остальные эндпоинты, кроме `health`, требуют `Authorization: Bearer <access_token>`.

> **Refresh-токен одноразовый.** Supabase заменяет его при каждом обновлении. Если храните его вместо пароля,
> каждый раз записывайте новый. Проще хранить в `server/.env` логин и пароль, токены держать в памяти
> и при 401 входить заново.

```bash
export TOKEN=...   # access_token из ответа login
AUTH="Authorization: Bearer $TOKEN"
```

## Эндпоинты

| Метод и путь | Назначение |
| --- | --- |
| `GET /api/v1/health` | `{ok, service:"pocket-radio-api", version, time}` — без токена |
| `GET /api/v1/me` | `{user, counts:{stations,playlists,saved_tracks,folders}, updated_at}` |
| `GET /api/v1/library?since=` | снимок аккаунта для кэша |
| `GET /api/v1/stations` | `{items:[StationDto], total}` |
| `GET /api/v1/stations/{id}` | `StationDto` (`id` или `sync_id`) |
| `GET /api/v1/stations/{id}/now` | текущий трек эфира |
| `GET /api/v1/playlists` | `{items:[{id,name,cover,items_count,updated_at}]}` |
| `GET /api/v1/playlists/{id}` | `{id,name,cover,updated_at,items:[PlaylistItemDto]}` |
| `GET /api/v1/music/search` | поиск по каталогам музыки |
| `GET /api/v1/music/track/{id}` | трек, свежий `stream_url`, `alternatives` |
| `GET /api/v1/radio/search` | станции Radio Browser |
| `POST /api/v1/resolve` | «что включить» |

### Общие поля воспроизведения

| Поле | Значение |
| --- | --- |
| `stream_url` | что отдавать iPad. Исходный публичный URL (для FLAC/OGG из Archive.org — MP3-производный). `null`, если отдавать нечего |
| `proxy_url` | тот же поток через `/api/stream?u=…` (параметр называется `u`) |
| `playable` | `false` — iPad это не декодирует |
| `format` | `mp3`, `aac`, `m4a`, `unknown` (расширения нет, считается пригодным) — играбельны; `hls`, `ogg`, `opus`, `flac`, `wav`, `cdda`, `7z`, `local`, `lan`, `none` и др. — нет |

**Правило клиента:** играть `stream_url`; при ошибке сети или TLS повторить с `proxy_url`.

### Станции

```bash
curl -s -H "$AUTH" "$BASE/api/v1/stations?favorite=true&sort=plays&limit=20"
```

Параметры: `q` (название, жанр, город, страна, теги), `favorite=true|false`, `folder` (id или имя папки),
`genre` (точное совпадение), `sort=name|last_played|plays`, `limit`, `offset`. Без `limit` возвращаются все станции.

```json
{"items":[{"id":"a","sync_id":"a","name":"SomaFM Groove","url":"http://ice1.somafm.com/groovesalad-128-mp3",
 "stream_url":"http://ice1.somafm.com/groovesalad-128-mp3",
 "proxy_url":"https://…/api/stream?u=http%3A%2F%2Fice1.somafm.com%2Fgroovesalad-128-mp3",
 "playable":true,"format":"mp3","kind":"http","genre":"Ambient","mood":"","city":"","country":"","tags":["ambient"],
 "logo":null,"homepage":null,"bitrate":128,"favorite":true,"created_at":"2026-11-02T09:00:00.000Z",
 "updated_at":"2026-12-01T10:00:00.000Z","last_played_at":null,"plays":3,"group_ids":[]}],"total":1}
```

- HLS: `playable:false`, адрес есть в `url` и `hls_url`.
- LAN-станции (`192.168.*`, `*.local` и т. п.): `stream_url` и `proxy_url` равны `null`, `format:"lan"`.
  Исходный адрес лежит в `url`: если ваш сервер в той же сети, он может отдать его iPad сам.
- `.pls` и `.m3u` разворачиваются на сервере до настоящего потока.
- `GET /stations/{id}` и `resolve` дополнительно проверяют `Content-Type` потоков без расширения.
  Список этого не делает, поэтому OGG-маунт без расширения в списке может иметь `format:"unknown"`.

### Что сейчас в эфире

```bash
curl -s -H "$AUTH" $BASE/api/v1/stations/a/now
```
```json
{"station_id":"a","title":"Chillinois","artist":"NDE","raw":"NDE - Chillinois","fetched_at":"2027-01-01T20:37:35.022Z"}
```
Нет метаданных: `{"station_id":"a","now_playing":null,"fetched_at":"…"}`. Кэш 8 с.

### Плейлисты

```bash
curl -s -H "$AUTH" $BASE/api/v1/playlists
curl -s -H "$AUTH" $BASE/api/v1/playlists/PLAYLIST_ID
```

`PlaylistItemDto`: `index` (с нуля, исходный порядок), `id`, `title`, `subtitle`, `album`, `url`, `stream_url`,
`proxy_url`, `kind`, `logo`, `genre`, `duration_s`, `source` (`station|archive|audius|openverse|wikimedia|web|local`),
`playable`, `format`.

Непригодные элементы не выбрасываются, а помечаются `playable:false` — пропускайте их в очереди.
`cover` может быть большой `data:image/…`-строкой (своя обложка пользователя).

### Снимок аккаунта

```bash
curl -s -H "$AUTH" "$BASE/api/v1/library?since=2026-12-31T00:00:00Z"
```
`{server_time, stations, playlists, folders, saved_tracks}`; плейлисты сразу с треками.
Сохраните `server_time` и передайте его в следующий `since` (в нём уже учтён запас 5 с).

С `since` возвращаются только изменённые документы, а также:

- `deleted: {stations:[sync_id], playlists:[id], saved_tracks:[id]}` — что убрать из кэша;
- `folders_changed` — если `false`, пустой `folders` означает «не менялись».

Удалённые объекты в основные списки не попадают. `saved_tracks[].id` — ключ документа `track:<название>:<исполнитель>`;
у треков, пойманных в эфире, адреса обычно нет (`format:"none"`).

### Каталог музыки

```bash
curl -s -H "$AUTH" -G $BASE/api/v1/music/search --data-urlencode 'q=Земфира' -d source=archive -d limit=20
```

`source=archive|audius|openverse|wikimedia|all` (по умолчанию `archive`), `limit` 1–50, `offset` до 500
(для `all` выдача ограничена первыми 100). Следующая страница — `next_offset`, `null` означает конец.

```json
{"query":"Земфира","source":"archive","items":[{"id":"archive:ZemfiraVmetro:01ZemfiraVmetro.mp3","source":"archive",
 "title":"В метро","artist":"Zemfira","album":"…","year":null,"duration_s":172,
 "thumbnail":"https://archive.org/services/img/ZemfiraVmetro",
 "stream_url":"https://archive.org/download/ZemfiraVmetro/01ZemfiraVmetro.mp3","proxy_url":"https://…/api/stream?u=…",
 "page_url":"https://archive.org/details/ZemfiraVmetro","format":"mp3","bitrate":192,"size_bytes":4140000,"playable":true}],
 "next_offset":20}
```

Поиск по Archive.org выдаёт только играбельные дорожки, не более 12 на релиз. Первый запрос по новой фразе
может идти до 8–20 с: это поиск релизов и чтение их метаданных. Повторный берётся из кэша (5 мин).
Ставьте клиентский таймаут не меньше 30 с.

```bash
curl -s -H "$AUTH" "$BASE/api/v1/music/track/$(python3 -c 'import urllib.parse,sys;print(urllib.parse.quote(sys.argv[1],safe=""))' 'archive:ZemfiraVmetro:01ZemfiraVmetro.mp3')"
```
Ответ — `MusicTrackDto` плюс `alternatives:[{id,format,bitrate,size_bytes,playable,stream_url,proxy_url}]`
(другие форматы той же дорожки; есть только у Archive.org).

Форматы `id`: `archive:<identifier>:<file>`, `audius:<id>`, `openverse:<uuid>`, `wikimedia:<pageid>`.

### Radio Browser

```bash
curl -s -H "$AUTH" "$BASE/api/v1/radio/search?q=jazz&country=RU&tag=rock&limit=20&offset=0"
```
`{items:[StationDto], next_offset}`; `id` вида `rb:<uuid>`, `sync_id:null`. `country` — код ISO или название.
Доступность конкретного эфира каталог не гарантирует.

### Resolve

```bash
curl -s -H "$AUTH" -H 'Content-Type: application/json' $BASE/api/v1/resolve -d '{"kind":"station","id":"a"}'
curl -s -H "$AUTH" -H 'Content-Type: application/json' $BASE/api/v1/resolve -d '{"kind":"playlist","id":"p1"}'
curl -s -H "$AUTH" -H 'Content-Type: application/json' $BASE/api/v1/resolve -d '{"kind":"track","id":"audius:DvpNO"}'
curl -s -H "$AUTH" -H 'Content-Type: application/json' $BASE/api/v1/resolve -d '{"kind":"url","url":"https://ice1.somafm.com/dronezone-128-mp3"}'
```
```json
{"playable":true,"kind":"playlist","title":"Mix","subtitle":"4 треков","logo":null,"format":"mp3","duration_s":null,
 "stream_url":"https://archive.org/download/…/03.mp3","proxy_url":"https://…/api/stream?u=…",
 "queue":[{"index":0,"id":"1","title":"…","subtitle":"","duration_s":499,"stream_url":"…","proxy_url":"…","playable":true,"format":"mp3"}]}
```
`id` для `station` — станция аккаунта или `rb:<uuid>`; для `track` — id каталога или `saved_tracks[].id`.
У плейлиста верхний `stream_url` — первый играбельный элемент.

## Ошибки

```json
{"error":{"code":"unauthorized","message":"access_token недействителен или истёк"}}
```

| HTTP | `code` | Когда |
| --- | --- | --- |
| 400 | `bad_request` | неверные параметры или JSON |
| 401 | `unauthorized` | нет токена, истёк, неверный пароль или refresh-токен |
| 403 | `forbidden_url` | `resolve` на внутренний адрес |
| 404 | `not_found` | нет объекта (в том числе чужого) или эндпоинта |
| 422 | `invalid_url` | не http(s), хост не найден |
| 429 | `rate_limited` | есть `Retry-After` |
| 502 | `upstream_error`, `upstream_timeout` | внешний сервис не ответил |
| 502 | `not_configured`, `internal_error` | нет переменных окружения; внутренний сбой |

Таймаут одного внешнего запроса 6–8 с. Лимиты на IP (в памяти инстанса): вход 10/мин,
refresh 30/мин, каталог 90/мин, аккаунт 240/мин.

## Кэш и CORS

- Аккаунт и вход: `Cache-Control: no-store`.
- Каталог: кэш в памяти 5 мин. На Cloudflare дополнительно edge-кэш, читается только после проверки токена.
- По умолчанию каталог тоже требует Bearer, поэтому на Vercel CDN-кэша нет (`private`).
- `API_PUBLIC_CATALOG=1` открывает `music/*` и `radio/search` без токена и включает `s-maxage=300`.
- CORS `*` только у `health`, `music/*`, `radio/search` (без cookies).

## Настройка деплоя

| Переменная | Обязательна | Назначение |
| --- | --- | --- |
| `SUPABASE_URL` | да* | URL проекта |
| `SUPABASE_ANON_KEY` | да* | публичный anon-ключ |
| `PUBLIC_BASE_URL` | нет | принудительный origin для `proxy_url` |
| `API_PUBLIC_CATALOG` | нет | `1` — каталог без токена |

\* Если не заданы, берутся `VITE_SUPABASE_URL` и `VITE_SUPABASE_ANON_KEY`, которые уже нужны веб-приложению.
На Cloudflare они должны быть доступны функциям (Settings → Variables and Secrets).

## Проверка

```bash
npm run test:api                                   # моки, без сети
POCKET_RADIO_BASE_URL=$BASE POCKET_RADIO_LOGIN=… POCKET_RADIO_PASSWORD=… node scripts/api-smoke.mjs
```

## Известные ограничения

- **TLS на iOS 8.4.1.** Сертификаты Let's Encrypt (корень ISRG Root X1) iOS доверяет начиная с 10-й версии,
  поэтому часть HTTPS-станций напрямую, скорее всего, не заиграет — используйте `proxy_url`.
  Цепочки обоих деплоев заканчиваются на GlobalSign Root CA. На реальном iPad это не проверялось.
- HLS, OGG/Opus, FLAC, WAV не декодируются. FLAC/OGG из Archive.org заменяются на MP3, если производный файл есть.
- CD-образы (`.bin`/`.cue`) и дорожки внутри `.7z` — только веб-плеер.
- Локальные файлы пользователя лежат на устройстве, в облаке их нет.
- `m4a` помечен играбельным, но файл с `moov` в конце `AudioFileStream` может не прочитать.
- На Vercel эфир через `proxy_url` обрывается через 300 с.
- `/api/stream` — существующий публичный релей, токен для него не нужен.
- Кэши и лимиты живут в памяти инстанса и не общие между инстансами.
