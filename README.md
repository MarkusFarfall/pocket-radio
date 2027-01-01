# Pocket Radio (`pocket-radio`)

Интернет-радио, подкаст-плеер и музыкальная медиатека в формате PWA. Поддерживает пользовательские потоки, глобальный поиск радиостанций, параметрический эквалайзер, офлайн-кэширование аудио и автоматическую синхронизацию медиатеки между устройствами.

🔗 **Живая версия:** [pocket-radio.markow39.online](https://pocket-radio.markow39.online) (Cloudflare Pages, функции в `functions/`)

**Стек:** React 19 · Vite 7 · TypeScript 5.9 · Tailwind CSS 4 · Dexie (IndexedDB) · HLS.js · Web Audio API · Supabase (Auth + RLS Sync) · Playwright

---

## Основные возможности

| Раздел | Что реализовано |
|---|---|
| **Радиопотоки** | Воспроизведение HTTP / Icecast / SHOUTcast / HLS-потоков, локальных сетевых адресов (LAN) и аудиофайлов с устройства |
| **Каталог и поиск** | Поиск станций по базе Radio Browser и геокаталогу Radio Garden (через same-origin серверный прокси), тематические подборки, поиск по мировому каталогу прямо из локального поиска |
| **Подкасты и Архив** | Подписка на RSS-ленты, офлайн-сохранение эпизодов и потоковое воспроизведение релизов из Internet Archive, открытая музыка Audius / Openverse / Wikimedia Commons |
| **Плейлисты и эквалайзер** | Пользовательские списки с обложками, импорт `.m3u`, многополосный эквалайзер на Web Audio API и шаринг станций по QR-коду |
| **Машина времени эфира** | MSE-буфер прямого эфира: перемотка назад до 90 с, возврат «В эфир» и мгновенное распознавание трека |
| **Адаптивный плеер** | Мобильный мини-/полноэкранный плеер и широкоэкранный «студийный» режим для десктопа с настраиваемыми темами оформления |
| **Статистика эфира** | Учёт времени прослушивания, история сессий и рейтинг любимых станций |
| **Аккаунты и синхронизация** | Автономные локальные профили (`IndexedDB` + `PBKDF2`) или облачная синхронизация станций, плейлистов, обложек и статистики через Supabase |
| **Доступность** | Ловушка фокуса и `inert`-фон в модалках, aria-подписи, клавиатурное управление (1–7 — разделы), контрастные токены |

---

## Инженерные особенности

- **Потоковое чтение дорожек CD-образов без скачивания всего диска:** для релизов Archive.org в форматах `.bin`/`.img` клиент разбирает разметку `.cue`, а серверная функция `api/archive-file.ts` запрашивает по `HTTP Range` исключительно байтовый диапазон выбранной аудиодорожки с учётом порядка байтов PCM (`BINARY` / `MOTOROLA`).
- **Изоляция данных между профилями:** каждый пользователь на устройстве получает собственную базу IndexedDB (`pocket-radio-u-<id>`), а гостевой режим работает в отдельной базе `local-radio`. В режиме локальной разработки приложение полностью автономно и не требует облачных ключей.
- **Оптимизация загрузки и работы офлайн:** движок `hls.js` и полноэкранная сцена вынесены в ленивые чанки и прогреваются после `window load`. Service Worker (v35) прекэширует оболочку сборки по манифесту `dist/manifest-assets.json` (ленивые экраны кэшируются в runtime по мере открытия) и открывает приложение полностью офлайн; скачанные треки и выпуски подкастов хранятся локально на устройстве.
- **Same-origin прокси каталогов и метаданных:** `api/radio-browser/*` (поиск, теги, страны, языки, `byuuid`, `byurl`), `api/radio-garden`, `api/openverse`, `api/nowplaying`, `api/recognize` и потоковый релей `api/stream.ts` работают и в продакшене (Vercel/Cloudflare Functions), и в dev-конфигурации Vite. Все прокси валидируют параметры и блокируют обращение к внутренним адресам (защита от SSRF).
- **Безопасность потока:** `src/lib/netGuard.ts` — единая точка проверки URL перед fetch (RFC1918/loopback/link-local/CGNAT/mapped-IPv6, блокировка text/html-ответов, ограничение размера), rate-limit на конечных точках.

---

## API для голосового ассистента (`/api/v1`)

REST API для внешнего сервера: вход в облачный аккаунт, станции, плейлисты, поиск музыки и радио, `resolve` — «что включить».
Общий код — `server/v1/`, работает на Cloudflare Pages и Vercel. Документация и примеры: [docs/api-ai-speaker.md](docs/api-ai-speaker.md).

```bash
npm run test:api                 # тесты на моках
node scripts/api-smoke.mjs       # прогон с настоящим аккаунтом (переменные — в документации)
```

---

## Структура проекта

```text
src/
  main.tsx                 точка входа и регистрация Service Worker
  App.tsx                  навигация, состояние плеера, хоткеи, модальные окна
  design/                  UI-слой: токены (tokens.css), компоненты (components.css),
                           shell (каркас и сайдбар), player (Stage/MiniPlayer),
                           modals, ui-примитивы, глобус (design/globe)
  features/globe/          WebGL-глобус «Радио планета»: движок, данные, вид
  lib/                     логика без JSX:
    player.ts                движок воспроизведения (HTMLAudio, Web Audio, ленивый HLS, MSE-буфер эфира)
    delayBuffer.ts           «Машина времени» прямого эфира (MediaSource DVR)
    db.ts                    схема IndexedDB на базе Dexie
    netGuard.ts              SSRF-guard для клиентских fetch
    safeStorage.ts           try-wrap над localStorage с fallback в память
    radiobrowser.ts          клиент каталога Radio Browser через same-origin прокси
    audius.ts / openverse.ts / archive.ts   открытые музыкальные источники
    auth/                    провайдеры авторизации: локальный (PBKDF2) и облачный (Supabase REST)
    syncPrefs.ts             двусторонняя синхронизация состояния профиля с Supabase
  utils/                   мелкие утилиты (cn, форматы, plural)
server/v1/                 общее ядро публичного API /api/v1
api/                       серверные функции (Vercel): прокси каталогов, поток, распознавание
functions/api/             те же конечные точки для Cloudflare Pages
supabase/                  идемпотентная SQL-схема таблиц, триггеров и политик RLS
tests/                     32 тестовые спецификации Playwright (плеер, эквалайзер, CUE/CDDA, офлайн, синхронизация)
docs/                      проектные документы (см. ниже)
```

---

## Документы

Папка `docs/` содержит рабочие заметки и концепты. Их статус:

| Документ | Статус |
|---|---|
| `docs/audit-fix-plan.md` | **план аудита 136 находок (декабрь 2026) — реализуется по батчам A–J, статусы внутри** |
| `docs/native-app-architecture.md` | **план, не реализовано** — архитектурный мастер-план нативных обёрток (Tauri/Electron/Wails) |
| `docs/ui-polish-plan.md` | смесь: отмеченные `[x]` пункты реализованы, остальное — план |
| `docs/premium-interfaces.md`, `docs/world-radio-map-concept.md` | **план, не реализовано** (частично: глобус реализован) |
| `docs/app-designs.md`, `docs/app-player.md` | дизайн-референсы, реализованы в основных чертах |
| `docs/account-sync.md`, `docs/equalizer.md`, `docs/statistics.md`, `docs/search-and-artwork.md`, `docs/discography-source.md`, `docs/release-sources.md`, `docs/discover-release-availability.md`, `docs/player-templates.md` | описания реализованных подсистем |

---

## Локальный запуск

```bash
npm ci
cp .env.example .env.local     # по умолчанию активируется полностью локальный режим без облака
npm run dev                    # http://localhost:5173
```

Сборка и проверка продакшен-версии:

```bash
npm run typecheck
npm run build                  # сборка в dist/ + inject-sw-precache (прекэш оболочки Service Worker)
npm run preview
```

### Подключение собственного проекта Supabase (опционально)

Для включения облачных аккаунтов и межплатформенной синхронизации задайте в `.env.local`:

```env
VITE_AUTH_PROVIDER=supabase
VITE_SUPABASE_URL=https://<your-project>.supabase.co
VITE_SUPABASE_ANON_KEY=<your-anon-key>
```

Затем выполните идемпотентный скрипт `supabase/schema.sql` в SQL-редакторе Supabase (создаёт таблицы с политиками RLS и RPC-функцию удаления аккаунта). Для входа по логину и кода восстановления выполните также миграцию `supabase/migrations/20261202_login_only_auth.sql` (RPC `set_my_recovery_code`, `reset_password_with_recovery_code`). Секретный `service_role` ключ клиенту не требуется и в переменные `VITE_*` не передаётся.

---

## Тестирование

В проекте 32 спецификации Playwright (адаптивные темы, аудиодвижок и эквалайзер, парсинг CUE/CDDA, импорт плейлистов, офлайн-режим и синхронизация). В CI на каждый push гоняется «ядро» — быстрые спеки без флейков (text, sync-utils, stats-utils, equalizer-engine, player-timers, archive-cdda), остальные — вручную/локально:

```bash
npx playwright install chromium
npm test
```

> Примечание: часть спек писалась под старые локаторы и может требовать обновления после рефакторингов UI (см. `docs/audit-fix-plan.md`, пункт №92).
