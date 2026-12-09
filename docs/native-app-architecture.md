# Архитектурный мастер-план создания нативного приложения Pocket Radio (Tauri v2 · Electron · Wails)

> **Статус документа:** Полная инженерная спецификация и дорожная карта (Master Architecture Blueprint)  
> **Объект трансформации:** Кодовая база `pocket-radio` (React 19 + TypeScript + Vite 7 + Tailwind v4 + Dexie IndexedDB + Web Audio `AudioWorklet` EQ + 4 WebGL-сцены + серверные прокси `api/*`)  
> **Целевые платформы:** Windows 10/11 (`x64`, `ARM64`), macOS 12+ (`Apple Silicon` + `Intel`), Linux (`Ubuntu/Debian/Fedora/Arch`, X11 & Wayland), а также Android и iOS (при выборе ветки **Tauri v2**)  
> **Главный архитектурный инвариант:** **Единый репозиторий (Single Codebase)** — веб-версия на Vercel продолжает работать и развиваться без малейших регрессий синхронно с нативным приложением.

---

## Содержание

1. [Глава 1. Резюме проекта и стратегические цели](#глава-1-резюме-проекта-и-стратегические-цели)
2. [Глава 2. Глубокое инженерное сравнение: Tauri v2 vs Electron vs Wails](#глава-2-глубокое-инженерное-сравнение-tauri-v2-vs-electron-vs-wails)
3. [Глава 3. Полный рентген текущей кодовой базы: что сломается при наивной упаковке `dist/`](#глава-3-полный-рентген-текущей-кодовой-базы-что-сломается-при-наивной-упаковке-dist)
4. [Глава 4. Единая мультиплатформенная архитектура и слой `PlatformBridge`](#глава-4-единая-мультиплатформенная-архитектура-и-слой-platformbridge)
5. [Глава 5. Локальный Нативный Медиа-Шлюз и парсер эфирных тегов `ICY StreamTitle`](#глава-5-локальный-нативный-медиа-шлюз-и-парсер-эфирных-тегов-icy-streamtitle)
6. [Глава 6. Эталонные реализации нативного ядра на всех трёх технологиях](#глава-6-эталонные-реализации-нативного-ядра-на-всех-трёх-технологиях)
   - [6.1. Вариант А — Tauri v2 (Rust + `axum` + `tokio`)](#61-вариант-а--tauri-v2-rust--axum--tokio)
   - [6.2. Вариант Б — Electron (Node.js + `contextBridge` + Castlabs AAC)](#62-вариант-б--electron-nodejs--contextbridge--castlabs-aac)
   - [6.3. Вариант В — Wails (Go + `net/http` + `ServeContent`)](#63-вариант-в--wails-go--nethttp--servecontent)
7. [Глава 7. Оконная система, Кастомный Titlebar, Системный Трей и Плавающий Мини-Виджет](#глава-7-оконная-система-кастомный-titlebar-системный-трей-и-плавающий-мини-виджет)
8. [Глава 8. Интеграция с Медиа-Центром ОС и Глобальные Горячие Клавиши](#глава-8-интеграция-с-медиа-центром-ос-и-глобальные-горячие-клавиши)
9. [Глава 9. Нативная Локальная Фонотека («Живые папки»), Аудиовывод и Вечный Офлайн](#глава-9-нативная-локальная-фонотека-живые-папки-аудиовывод-и-вечный-офлайн)
10. [Глава 10. Графика WebGL 2.0 и Аппаратный Энерго-Губернатор на Десктопе и Ноутбуках](#глава-10-графика-webgl-20-и-аппаратный-энерго-губернатор-на-десктопе-и-ноутбуках)
11. [Глава 11. Облачная Синхронизация, Системный Keychain и Deep Links (`pocketradio://`)](#глава-11-облачная-синхронизация-системный-keychain-и-deep-links-pocketradio)
12. [Глава 12. Модель Безопасности и Защита Периметра (Security & CSP)](#глава-12-модель-безопасности-и-защита-периметра-security--csp)
13. [Глава 13. Выход на Мобильные Платформы (Android и iOS через Tauri v2)](#глава-13-выход-на-мобильные-платформы-android-и-ios-через-tauri-v2)
14. [Глава 14. Сборка, Подпись Кода (Code Signing), Нотаризация и Автообновления](#глава-14-сборка-подпись-кода-code-signing-нотаризация-и-автообновления)
15. [Глава 15. Готовый CI/CD Конвейер Релизов в GitHub Actions](#глава-15-готовый-cicd-конвейер-релизов-в-github-actions)
16. [Глава 16. Поэтапная Дорожная Карта (Roadmap), Риски и Матрица Приёмки (QA)](#глава-16-поэтапная-дорожная-карта-roadmap-риски-и-матрица-приёмки-qa)

---

## Глава 1. Резюме проекта и стратегические цели

**Pocket Radio** уже обладает зрелой архитектурой современного аудиоплеера: собственным звуковым трактом на базе `AudioWorklet` (10-полосный параметрический эквалайзер с предкомпенсацией клиппинга и задержкой прямого эфира `DelayBuffer`), отказоустойчивым движком связи (`resilience.ts` с бесшовным переходом в офлайн-плейлисты или процедурный эмбиент `ambient.ts`), поиском по каталогам радиостанций и открытым архивам (`Radio Browser`, `Radio Garden`, `Internet Archive` включая посекторное чтение CD-образов `.bin/.cue`), облачной синхронизацией и 4 нативными WebGL-сценами живого фона (*Жидкая Аврора*, *Пульсар*, *Неоновый ландшафт*, *Виниловый резонанс*).

Однако работа внутри обычной вкладки браузера накладывает фундаментальные ограничения, которые невозможно обойти в рамках веб-песочницы:

1. **Проблема CORS и Web Audio:** браузер запрещает `MediaElementAudioSourceNode` читать сэмплы аудиопотоков без заголовка `Access-Control-Allow-Origin`. Сейчас на сайте это решается серверным проксированием через Vercel (`api/stream.ts`), что тратит серверный трафик и лимиты функций при многочасовом прослушивании.
2. **Недоступность эфирных метаданных Icecast/Shoutcast (`ICY`):** тег `<audio>` в браузере не умеет запрашивать `Icy-MetaData: 1` и вырезать блоки `StreamTitle='Artist - Track'` из бинарного потока.
3. **Копирование локальной музыки:** добавление собственной коллекции FLAC/MP3 в браузере требует копирования файлов внутрь `Cache API` (`localFiles.ts`), удваивая занятое место на диске и рискуя автоматической очисткой хранилища со стороны ОС/браузера.
4. **Отсутствие фоновой эргономики ОС:** вкладка случайно закрывается вместе с браузером, нет иконки в системном трее, нет мини-виджета поверх окон, глобальных хоткеев сохранения песни из эфира и выбора конкретного аудиовыхода (ЦАП / наушники отдельно от системного звука).

### Целевые показатели нативного приложения Pocket Radio

| Метрика | Веб-версия (вкладка Chrome + Vercel) | Целевое Нативное Приложение |
| :--- | :--- | :--- |
| **Размер дистрибутива** | PWA-кэш ~3.5 МБ | **5–10 МБ** (Tauri / Wails) или **~105 МБ** (Electron) |
| **ОЗУ при работе в системном трее** | 180–350 МБ (вкладка + процессы браузера) | **45–85 МБ** (Tauri / Wails) со свёрнутым окном |
| **Нагрузка на GPU в свёрнутом режиме** | 0% (при неактивной вкладке) | **Строго 0.0% GPU / 0 FPS** при сворачивании в трей или перекрытии окна |
| **Расход серверного трафика прокси Vercel** | ~55–140 МБ/час на 1 слушателя с EQ | **0 байт** (весь прокси-трафик идёт локально внутри ПК `127.0.0.1`) |
| **Работа эквалайзера и 64-полосного FFT** | Зависит от доступности `/api/stream` | **100% потоков мира** (включая `http://` и домашние LAN-серверы) |
| **Живые названия треков радио (`ICY`)** | Только если есть сторонний JSON API | **Нативное извлечение `StreamTitle` прямо из потока станции** |
| **Локальная коллекция FLAC / MP3** | Копирование в `Cache API` браузера | **Мгновенное прямое чтение с диска + автосканирование папок** |

---

## Глава 2. Глубокое инженерное сравнение: Tauri v2 vs Electron vs Wails

Ниже приведено объективное сравнение трёх фреймворков применительно именно к аудио- и графическому стеку **Pocket Radio**.

### 2.1. Сводная архитектурная матрица (18 критериев)

| № | Инженерный критерий | **Tauri v2** (Rust + OS WebView) | **Electron** (Node.js + Chromium) | **Wails v2 / v3** (Go + OS WebView) |
| :-: | :--- | :--- | :--- | :--- |
| 1 | **Язык нативного ядра** | **Rust** (безопасность памяти, нулевой GC) | **TypeScript / Node.js** (единый язык с фронтом) | **Go** (простейшая конкурентность, быстрая компиляция) |
| 2 | **Движок рендера UI и WebGL** | Win: `WebView2` (Chromium)<br>macOS: `WKWebView` (WebKit)<br>Linux: `WebKitGTK` | Встроенный **Chromium** (идентичен на всех ОС) | Win: `WebView2` (Chromium)<br>macOS: `WKWebView` (WebKit)<br>Linux: `WebKitGTK` |
| 3 | **Размер установщика** | **~4.5 – 9 МБ** | **~95 – 145 МБ** | **~8 – 14 МБ** |
| 4 | **ОЗУ в активном окне (Stage + 3D)** | **~95 – 150 МБ** | **~280 – 480 МБ** | **~105 – 165 МБ** |
| 5 | **ОЗУ при сворачивании в трей** | **~42 – 75 МБ** | **~190 – 310 МБ** | **~50 – 85 МБ** |
| 6 | **Время холодного старта** | **0.25 – 0.5 с** | **0.9 – 1.8 с** | **0.3 – 0.6 с** |
| 7 | **Кодеки радио `AAC / HE-AAC (aacp)`** | Win и macOS: **из коробки аппаратно**;<br>Linux: через пакеты `gstreamer1.0-*` | **Внимание:** в ванильном Electron **НЕТ лицензии AAC**! Нужен `@castlabs/electron-releases` или WASM-декодер | Win и macOS: **из коробки аппаратно**;<br>Linux: через пакеты `gstreamer1.0-*` |
| 8 | **Кодеки `FLAC`, `Opus`, `Ogg`, `MP3`** | Полная поддержка на всех 3 ОС | Полная поддержка на всех 3 ОС | Полная поддержка на всех 3 ОС |
| 9 | **Шейдеры WebGL 2.0 (`terrain`, `vinyl`)** | Отлично на Win (ANGLE) и macOS (Metal); на Linux Nvidia/Wayland требует флага `WEBKIT_DISABLE_DMABUF_RENDERER` при сбоях драйвера | **Эталонная стабильность ANGLE** на всех ОС | Как у Tauri (зависит от системного WebView) |
| 10 | **CSS `backdrop-filter` (матовое стекло)** | 60 FPS на Win/macOS; на слабых Linux GPU срабатывает ваш Эко-режим | Предсказуемо везде | Как у Tauri |
| 11 | **Перенос `api/stream.ts` и `archive-file.ts`** | Переписывается на Rust (`axum` + `reqwest`, ~180 строк) | **Переносится за 15 минут** (код уже на `node:http`!) | Переписывается на Go (`net/http`, ~120 строк — самый лаконичный код) |
| 12 | **Нативный системный трей** | Встроен в ядро Tauri v2 (`tray-icon`) | Встроен в ядро (`Tray`) | Встроен в Wails v3 (`systray`) |
| 13 | **Автообновления (Delta / Ed25519)** | Официальный `tauri-plugin-updater` (встроенная проверка подписи) | Официальный `electron-updater` (Squirrel / NSIS / AppImage) | Нет единого стандарта (нужна самописная обвязка над `go-update`) |
| 14 | **Медиа-панель ОС (SMTC / MPRIS)** | Крейт `souvlaki` / `tauri-plugin-media` | Встроено в Chromium + пакеты для MPRIS/Discord | Сторонние CGo/D-Bus обёртки |
| 15 | **Мобильная сборка (Android + iOS)** | **ДА (официально в Tauri v2!)** | **НЕТ** | **НЕТ** |
| 16 | **Модель безопасности (ACL)** | Capability-based система разрешений на каждый метод IPC и путь ФС | Требует ручной дисциплины (`contextIsolation`, `sandbox`, валидация IPC) | Прямой вызов экспортированных Go-методов |
| 17 | **Поддержка старых ОС** | Win 10/11 (на Win 10 WebView2 ставится автоматически инсталлятором), macOS 11+ | Win 10/11, macOS 11+, старые Linux | Win 10/11, macOS 11+ |
| 18 | **Порог входа и скорость разработки** | Средний (требуется базовый Rust для прокси и плагинов) | **Минимальный** (100% TypeScript) | Низкий (Go учится за пару вечеров) |

### 2.2. Подробный разбор главной скрытой ловушки Electron с радиопотоками (`AAC+`)
Более **45% современных интернет-радиостанций** (особенно европейских и российских потоков 64–128 кбит/с из каталогов `Radio Browser` и `Radio Garden`) вещают в формате **AAC / HE-AAC v1 / HE-AAC v2 (`audio/aac`, `audio/aacp`, ADTS-контейнер)**.
- Обычные браузеры Chrome, Edge и Safari содержат проприетарные лицензионные декодеры AAC.
- **Стандартный бинарник Electron собирается из open-source Chromium БЕЗ проприетарных кодеков MPEG-LA!** В результате в чистом Electron потоки `.aac` и `audio/aacp` выдают `MEDIA_ELEMENT_ERROR: Format error`.
- **Как это решается, если выбран Electron:**
  1. Использовать сборку **`@castlabs/electron-releases`** (официально применяемый индустрией дистрибутив Electron со включёнными аудиокодеками), **или**
  2. Подключить в локальном Node-прокси прозрачный транскодер `ffmpeg-static` / легковесный WASM-демультиплексор `icecast-metadata-player` (`mse` / Web Audio декодер `mpg123-decoder` + `faad2-wasm`), который на лету декодирует `AAC+` в PCM!
- **Почему у Tauri v2 и Wails этой проблемы нет на Windows и macOS:** `WebView2` (Microsoft Edge) на Windows 10/11 и `WKWebView` (Apple CoreAudio) на macOS используют системные аппаратные декодеры ОС, которые поддерживают `AAC`, `HE-AAC v1/v2`, `ALAC` и `FLAC` из коробки с нулевой нагрузкой на CPU.

### 2.3. Итоговая рекомендация по выбору стека
- **Выбирайте Tauri v2 (основной рекомендуемый трек)**, если хотите получить эталонное, мгновенно запускающееся приложение весом **~6 МБ**, потребляющее минимум памяти в трее, со встроенным криптографически защищённым автоапдейтером и возможностью выпустить **Android / iOS приложения** из этой же кодовой базы.
- **Выбирайте Electron**, если вам критично иметь 100% одинаковый Chromium на всех Linux-окружениях и хочется писать весь бэкенд исключительно на знакомом **TypeScript/Node.js**, переиспользовав `api/stream.ts` и `api/archive-file.ts` практически без переписывания.
- **Выбирайте Wails**, если вам симпатичен **Go** за его простоту и скорость написания сетевых прокси/парсеров, а мобильные платформы Android/iOS не планируются.

> **Архитектурная страховка:** благодаря слою `src/platform/` из Главы 4 вся бизнес-логика фронтенда изолирована от конкретного фреймворка. Вы не попадаете в vendor lock-in.

---

## Глава 3. Полный рентген текущей кодовой базы: что сломается при наивной упаковке `dist/`

Перед проектированием мы провели полный аудит исходников `pocket-radio`. Ниже перечислены **все 10 конкретных мест в коде**, которые перестанут работать или поведут себя некорректно при простом открытии собранной папки `dist/` в нативном окне — и точные инженерные решения для каждого из них.

| № | Файл и строки в репозитории | Текущее поведение в браузере | Что произойдёт в нативном окне без доработки | Инженерное решение в нативной архитектуре |
| :-: | :--- | :--- | :--- | :--- |
| **1** | `src/lib/player.ts` (строки `309–340`, `708`) | При включённом эквалайзере или визуализаторе проверяет `/api/stream?u=probe` и перенаправляет без-CORS потоки через `/api/stream?u=...`. | В десктопном бандле нет маршрута `/api/stream` → проба вернёт `404`, эквалайзер уйдёт в `cors-bypass`, а WebGL-фоны потеряют реальный FFT на станциях без CORS. | Переключить `proxyUrl()` на локальный нативный медиа-шлюз `http://127.0.0.1:${port}/stream?u=...&t=${token}` (Глава 5). |
| **2** | `src/lib/archive.ts` (`:898`) и `src/lib/cdda.ts` (`:283`) | Загружает `.cue`-разметку и выровненные по `2352` байта секторы образов `.bin/.iso` через `/api/archive-file?...` с заголовком `Range`. | Относительный запрос `/api/archive-file` упадёт с `404` — перестанут играть CD-рипы с Internet Archive. | Обрабатывать `/archive-file` в том же локальном нативном шлюзе с проверкой кратности `2352` байтам и пробросом `206 Partial Content`. |
| **3** | `src/lib/radiobrowser.ts` (`:6`) | Шлёт запросы на `const RADIO_BROWSER_API = "/api/radio-browser"` (проксируется Vite / Vercel). | Поиск радиостанций, стран, тегов и счётчик кликов перестанут работать (`404`). | Маршрутизировать через нативный HTTP-клиент с автоматическим перебором живых зеркал `de1/fi1/nl1.api.radio-browser.info` и заголовком `User-Agent: PocketRadio-Desktop/1.0`. |
| **4** | `src/lib/sources.ts` (`:88`) | Ищет станции Radio Garden через `/api/radio-garden/search?q=...` для обхода отсутствующего CORS у `radio.garden`. | Поиск по Radio Garden сломается из-за `404` (или CORS при прямом вызове из WebView). | Проксировать запросы к `https://radio.garden/api/...` через нативный IPC/шлюз без ограничений браузерного CORS. |
| **5** | `src/lib/connectivity.ts` (строки `8–12`: `/connectivity.txt`) | Пингует `/connectivity.txt?pr_ping=...` и проверяет строку `"pocket-radio-online"`, чтобы отличить живую сеть от сбоя одного домена. | **Критическая скрытая ловушка!** В Tauri/Electron/Wails файл `public/connectivity.txt` зашит локально внутрь бинарника! Даже при выдернутом кабеле интернета `fetch("/connectivity.txt")` мгновенно вернёт `200 OK` с диска, обманув `connectivity.ts` и сломав автопереход в офлайн (`resilience.ts`)! | В нативном режиме пропускать локальный `PROBE_PATH` и проверять реальный выход в сеть через нативный сокет/пробы `EXTERNAL_PROBES` + системный статус сетевого интерфейса ОС. |
| **6** | `src/main.tsx` (строки `20–26`) и `public/sw.js` | В `PROD`-сборке регистрирует Service Worker `sw.js`, кэширующий оболочку `radio-shell-v7` и картинки `radio-img-v2`. | На кастомных протоколах (`wails://`, `file://`, `tauri://`) SW либо выбрасывает ошибку, либо зря дублирует в кэше файлы, которые и так лежат локально на SSD пользователя. | Обернуть регистрацию в `if (!platform.isNative && "serviceWorker" in navigator && import.meta.env.PROD)`. |
| **7** | `src/lib/localFiles.ts` и `playlists.ts` (`local.pocket-radio.invalid`) | Локальные треки с компьютера читаются из `<input type="file">`, целиком клонируются в `Cache API` под фиктивным URL `https://local.pocket-radio.invalid/...`. | При добавлении папки на 20 ГБ FLAC приложение скопирует ещё 20 ГБ внутрь профиля WebView! | На десктопе сохранять реальный путь к файлу (`filePath`) и стримить напрямую с диска через локальный сервер с поддержкой `Range` без единого лишнего байта копирования. |
| **8** | `src/lib/offline.ts` (`radio-audio-v1`) | Скачанные для офлайна выпуски подкастов и треки Archive.org хранятся в браузерном `Cache API`. | В `WKWebView` (macOS/iOS) система может принудительно очистить браузерный кэш при нехватке места или обновлении ОС. | В нативном приложении сохранять офлайн-файлы в постоянную директорию данных приложения (`AppData/Local/PocketRadio/offline` или `~/Music/Pocket Radio`). |
| **9** | `src/design/ui/DynamicBackground.tsx` (строки `558–580`) | Заморозка `0 FPS` опирается на `document.visibilityState === "hidden"` и `window.blur`. | Если окно не свёрнуто, а свёрнуто **в системный трей** или полностью перекрыто окном игры, некоторые WebView не меняют `visibilityState` сразу. | Пробрасывать жесткий флаг `nativeWindowHidden` из событий трея, `NSWindowOcclusionState` (macOS) и `LockScreen` прямо в губернатор `DynamicBackground`. |
| **10** | `http://` потоки и локальные радиосерверы `192.168.x.x` (`isLanUrl`) | Если страница открыта по `https://`, браузер блокирует незашифрованные `http://` радиопотоки как Mixed Content. | На `https://tauri.localhost` прямая вставка `http://icecast.local:8000/live` в `<audio>` заблокируется политикой Mixed Content. | Пропускать `http://` потоки через локальный шлюз `http://127.0.0.1:${port}/stream` (с разрешением LAN-адресов при включённой настройке пользователя). |

---

## Глава 4. Единая мультиплатформенная архитектура и слой `PlatformBridge`

Главный принцип проектирования: **никаких `if (window.__TAURI__)` разбросанных по 40 файлам UI и плеера**. Вся разница между браузером, Tauri, Electron и Wails инкапсулируется в одном каталоге `src/platform/`.

### 4.1. Целевая структура директорий репозитория

```text
pocket-radio/
├── api/                              # Серверные функции Vercel (остаются для Web-версии!)
│   ├── stream.ts
│   ├── archive-file.ts
│   ├── radio-browser/
│   └── radio-garden/
├── public/                           # Общая статика (иконки, манифест, sw.js для Web)
├── src/
│   ├── platform/                     # <-- НОВЫЙ ЕДИНЫЙ АДАПТЕР ПЛАТФОРМЫ
│   │   ├── types.ts                  # Строгие интерфейсы PlatformBridge
│   │   ├── index.ts                  # Автовыбор адаптера (tree-shakable при веб-сборке)
│   │   ├── webBridge.ts              # Поведение для браузера / PWA (текущая логика)
│   │   ├── tauriBridge.ts            # Реализация для Tauri v2 (Desktop + Android/iOS)
│   │   ├── electronBridge.ts         # Реализация для Electron (через window.pocketDesktop)
│   │   └── wailsBridge.ts            # Реализация для Wails (через window.go.main.App)
│   ├── design/
│   │   ├── shell/
│   │   │   ├── DesktopTitlebar.tsx   # <-- Адаптивная шапка окна (macOS overlay / Win кнопки)
│   │   │   └── MiniWidgetApp.tsx     # <-- Сверхлёгкий корень для Always-on-Top мини-капсулы
│   │   └── ...                       # Все текущие экраны (Home, Catalog, Stage, Settings...)
│   └── lib/                          # Единое ядро плеера, эквалайзера, БД и WebGL-фонов
├── src-tauri/                        # Нативное ядро Варианта А (Rust / Tauri v2)
│   ├── Cargo.toml
│   ├── tauri.conf.json
│   ├── capabilities/default.json
│   └── src/
│       ├── main.rs
│       ├── lib.rs
│       ├── proxy.rs                  # Локальный стрим-шлюз + демультиплексор ICY + Range
│       ├── tray.rs                   # Живое системное меню в трее
│       ├── media_controls.rs         # SMTC / macOS Now Playing / Linux MPRIS2
│       └── library_scanner.rs        # Индексатор локальных папок FLAC/MP3 и вотчер
├── electron/                         # (Альтернатива: Вариант Б — Electron)
└── wails/                            # (Альтернатива: Вариант В — Wails)
```

### 4.2. Полный TypeScript-контракт `src/platform/types.ts`

```ts
export type RuntimeKind = "web" | "tauri" | "electron" | "wails";
export type DesktopOs = "windows" | "macos" | "linux" | "android" | "ios" | "unknown";

export interface IcyMetadataEvent {
  streamUrl: string;
  rawTitle: string;
  artist?: string;
  title: string;
  icyName?: string;
  icyBr?: number;
  receivedAt: number;
}

export interface ScannedAudioTrack {
  filePath: string;
  fileSize: number;
  mtimeMs: number;
  title: string;
  artist?: string;
  album?: string;
  trackNo?: number;
  durationSec?: number;
  genre?: string;
  coverDataUrl?: string;
}

export interface OsMediaPayload {
  title: string;
  artist: string;
  album?: string;
  artworkUrl?: string;
  playing: boolean;
  isLive: boolean;
  positionSec?: number;
  durationSec?: number;
  isFavorite?: boolean;
}

export interface WindowVisibilityState {
  visible: boolean;
  minimized: boolean;
  inTray: boolean;
  occluded: boolean;
  onBattery: boolean;
}

export interface PlatformBridge {
  readonly kind: RuntimeKind;
  readonly os: DesktopOs;
  readonly isNative: boolean;
  readonly isDesktop: boolean;
  readonly isMobileNative: boolean;

  /** Инициализация моста при старте приложения (получение порта и токена локального шлюза). */
  init(): Promise<void>;

  /* --- 1. Сетевой и потоковый шлюз (замена Vercel /api/*) --- */
  resolveStreamProxyUrl(targetStreamUrl: string, opts?: { allowLan?: boolean }): string;
  isStreamProxyAvailable(): Promise<boolean>;
  resolveArchiveFileUrl(params: { mode: "cue" | "cdda"; identifier: string; file: string }): string;
  resolveLocalDiskAudioUrl(filePath: string): string;
  fetchCatalogJson<T>(service: "radio-browser" | "radio-garden", pathWithQuery: string, signal?: AbortSignal): Promise<T>;
  subscribeIcyMetadata(cb: (ev: IcyMetadataEvent) => void): () => void;

  /* --- 2. Локальная фонотека и офлайн-файлы на диске --- */
  pickLocalAudioFiles(): Promise<ScannedAudioTrack[] | null>;
  pickWatchedMusicFolder(): Promise<string | null>;
  scanMusicFolder(folderPath: string): Promise<ScannedAudioTrack[]>;
  saveOfflineAudioFile(stationId: string, sourceUrl: string, onProgress?: (pct: number) => void): Promise<{ localUrl: string; bytes: number }>;
  removeOfflineAudioFile(stationId: string): Promise<void>;
  revealInFileManager(filePathOrStationId: string): Promise<void>;

  /* --- 3. Окно, Трей, Мини-виджет и Энергосбережение --- */
  minimizeWindow(): Promise<void>;
  toggleMaximizeWindow(): Promise<void>;
  closeOrHideToTray(preferTray: boolean): Promise<void>;
  toggleMiniWidgetWindow(open?: boolean): Promise<void>;
  setAlwaysOnTop(enabled: boolean): Promise<void>;
  subscribeWindowState(cb: (state: WindowVisibilityState) => void): () => void;

  /* --- 4. Интеграция с Медиа-центром ОС и Системным треем --- */
  publishOsMediaState(payload: OsMediaPayload): void;
  updateTrayMenuFavorites(favorites: { id: string; name: string }[]): void;
  subscribeNativeCommand(
    cb: (cmd:
      | { type: "toggle" | "next" | "prev" | "surprise" | "save-current-track" }
      | { type: "play-station"; id: string }
      | { type: "play-ambient"; sceneId: string }
      | { type: "set-sleep"; minutes: number | null }
      | { type: "open-deep-link"; url: string }
      | { type: "open-playlist-files"; paths: string[] }
    ) => void
  ): () => void;

  /* --- 5. Обновления и Автозапуск --- */
  getAutoStartEnabled(): Promise<boolean>;
  setAutoStartEnabled(enabled: boolean): Promise<void>;
  checkForAppUpdate(): Promise<{ available: boolean; version?: string; notes?: string }>;
  installAppUpdate(): Promise<void>;
}
```

### 4.3. Автоматическое определение среды (`src/platform/index.ts`)

```ts
import type { PlatformBridge, RuntimeKind } from "./types";
import { webBridge } from "./webBridge";

export function detectRuntime(): RuntimeKind {
  if (typeof window === "undefined") return "web";
  const w = window as Window & {
    __TAURI_INTERNALS__?: unknown;
    pocketDesktop?: unknown;
    go?: { main?: { App?: unknown } };
  };
  if (w.__TAURI_INTERNALS__) return "tauri";
  if (w.pocketDesktop) return "electron";
  if (w.go?.main?.App) return "wails";
  return "web";
}

export let platform: PlatformBridge = webBridge;

export async function bootPlatform(): Promise<PlatformBridge> {
  const kind = detectRuntime();
  if (kind === "tauri") {
    const { createTauriBridge } = await import("./tauriBridge");
    platform = createTauriBridge();
  } else if (kind === "electron") {
    const { createElectronBridge } = await import("./electronBridge");
    platform = createElectronBridge();
  } else if (kind === "wails") {
    const { createWailsBridge } = await import("./wailsBridge");
    platform = createWailsBridge();
  }
  await platform.init();
  return platform;
}
```
Обратите внимание на динамический `await import("./tauriBridge")`: при обычной сборке сайта для Vercel бандлер не тянет нативные SDK в основной веб-чанк пользователей браузера.

---

## Глава 5. Локальный Нативный Медиа-Шлюз и парсер эфирных тегов `ICY StreamTitle`

Это ключевое архитектурное звено, превращающее десктопный Pocket Radio из «обёрнутого сайта» в профессиональный радиоприёмник.

### 5.1. Почему именно локальный HTTP-шлюз `127.0.0.1:0`, а не кастомная URI-схема?
Во всех трёх фреймворках есть кастомные протоколы (`tauri://`, `protocol.handle('app')` в Electron, `AssetServer` в Wails). Но у системных WebView (особенно `WKWebView` на macOS и `WebKitGTK` на Linux) есть жёсткие системные ограничения на кастомные схемы для `<audio>` и `<video>`:
1. `WKWebView` некорректно обрабатывает частичные запросы `Range: bytes=...` (`206 Partial Content`) на нестандартных протоколах — из-за этого ломается перемотка длинных FLAC/MP3 и чтение CD-образов `cdda.ts`.
2. Бесконечные live-потоки Icecast по кастомным схемам буферизуются в памяти некоторых версий WebKit вместо потоковой отдачи чанками.
3. В то же время **`http://127.0.0.1:<port>`** официально трактуется спецификацией W3C *Secure Contexts* как **доверенный источник (Potentially Trustworthy Origin)** на всех ОС:
   - не блокируется политиками Mixed Content даже внутри `https://tauri.localhost`;
   - на 100% поддерживает потоковый `chunked` стриминг радио, `Range`-перемотку (`206 Partial Content`), `hls.js`, `AudioWorklet` эквалайзер и `AnalyserNode` без малейшего тейнтинга!

### 5.2. Как устроен потоковый демультиплексор `ICY` внутри локального шлюза
Когда клиент открывает радиостанцию через локальный шлюз:
1. Нативный шлюз проверяет **одноразовый криптографический токен сессии** `t=<256-bit-hex>` (сгенерированный при старте приложения в памяти процесса). Любой запрос без верного токена мгновенно получает `403 Forbidden`.
2. Шлюз открывает исходящее соединение с радиостанцией, добавляя заголовок:
   ```http
   Icy-MetaData: 1
   User-Agent: PocketRadio/2.0
   ```
3. Если сервер радиостанции поддерживает метаданные Icecast/Shoutcast, он отвечает заголовком `icy-metaint: 16000` (например, каждые `16000` байт чистого аудио следует `1` байт длины `L`, за которым идут `L * 16` байт текста вида `StreamTitle='Кино - Спокойная ночь';`).
4. **Автомат состояний (State Machine) шлюза на лету в буфере чтения:**
   - пересылает ровно `16000` байт чистого звука в сокет `<audio>` элемента (иначе невырезанный текстовый блок внутри MP3/AAC вызовет щелчок декодера!);
   - считывает байт `L`:
     - если `L == 0` (песня не изменилась) — сразу продолжает пересылать следующие `16000` байт аудио (накладные расходы = 1 байт на 16 КБ!);
     - если `L > 0` — вычитывает `L * 16` байт, декодирует строку (с автоопределением UTF-8 / Windows-1251 через логику, аналогичную вашему `src/lib/text.ts`!), парсит `Artist — Title` и отправляет IPC-событие `icy-meta` во фронтенд!
5. Во фронтенде `player.ts` принимает `icy-meta` и обновляет `state.meta`, историю эфира `state.history`, карточку в `MiniPlayer`, `Stage` и системное уведомление ОС!

### 5.3. Защита от SSRF и работа с локальной домашней сетью (`LAN`)
В текущем `api/stream.ts` на Vercel приватные IP (`192.168.*`, `10.*`, `127.*`) строго запрещены (`PRIVATE_HOST`), потому что сервер публичный.
На **персональном компьютере пользователя** ситуация обратная: у пользователя дома часто крутится собственный сервер **Icecast / Navidrome / Jellyfin / MPD** на `http://192.168.1.50:8000/stream` (в коде `pocket-radio` даже уже есть тип потока `kind: "lan"` и хелпер `isLanUrl` в `templates.ts`!).
Поэтому в локальном нативном шлюзе:
- адрес `127.0.0.1` / `localhost` самого шлюза блокируется от рекурсивного самовызова (защита от петли);
- адреса домашней подсети (`192.168.0.0/16`, `10.0.0.0/8`, `.local`) **разрешаются**, если запрос подписан валидным `sessionToken` самого приложения и в настройках включён доступ к LAN-потокам!

---

## Глава 6. Эталонные реализации нативного ядра на всех трёх технологиях

Ниже приведены реальные рабочие каркасы бэкенда для каждого из трёх вариантов, чтобы при старте разработки не тратить время на эксперименты с нуля.

---

### 6.1. Вариант А — Tauri v2 (Rust + `axum` + `tokio`)

#### Зависимости `src-tauri/Cargo.toml`
```toml
[package]
name = "pocket-radio"
version = "1.0.0"
edition = "2021"

[lib]
name = "pocket_radio_lib"
crate-type = ["staticlib", "cdylib", "rlib"]

[build-dependencies]
tauri-build = { version = "2", features = [] }

[dependencies]
tauri = { version = "2", features = ["tray-icon", "macos-private-api"] }
tauri-plugin-single-instance = "2"
tauri-plugin-global-shortcut = "2"
tauri-plugin-autostart = "2"
tauri-plugin-updater = "2"
tauri-plugin-dialog = "2"
tauri-plugin-fs = "2"
tauri-plugin-shell = "2"
tauri-plugin-window-state = "2"
tauri-plugin-deep-link = "2"

tokio = { version = "1", features = ["full"] }
axum = "0.8"
reqwest = { version = "0.12", default-features = false, features = ["stream", "rustls-tls", "gzip"] }
futures-util = "0.3"
bytes = "1"
serde = { version = "1", features = ["derive"] }
serde_json = "1"
rand = "0.8"
url = "2"
lofty = "0.22"      # Мгновенное чтение ID3v2 / FLAC / Vorbis / MP4 тегов и обложек
notify = "7"        # Кроссплатформенный файловый вотчер папок с музыкой
souvlaki = "0.8"    # Нативные системные медиа-панели SMTC / MPRIS2 / macOS MediaCenter
```

#### Реализация потокового шлюза и демультиплексора `ICY` (`src-tauri/src/proxy.rs`)
```rust
use axum::{
    body::Body,
    extract::{Query, State},
    http::{HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Router,
};
use bytes::{Bytes, BytesMut};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use tauri::{AppHandle, Emitter};
use tokio::net::TcpListener;

#[derive(Clone)]
pub struct ProxyState {
    pub token: String,
    pub port: u16,
    pub client: reqwest::Client,
    pub app: AppHandle,
}

#[derive(Deserialize)]
pub struct StreamQuery {
    pub u: String,
    pub t: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct IcyMetaPayload {
    pub stream_url: String,
    pub raw_title: String,
}

pub async fn spawn_local_gateway(app: AppHandle, token: String) -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();

    let client = reqwest::Client::builder()
        .user_agent("PocketRadio-Desktop/1.0")
        .redirect(reqwest::redirect::Policy::limited(6))
        .build()
        .map_err(|e| e.to_string())?;

    let state = Arc::new(ProxyState { token, port, client, app });

    let router = Router::new()
        .route("/stream", get(handle_stream))
        .with_state(state);

    tokio::spawn(async move {
        let _ = axum::serve(listener, router).await;
    });

    Ok(port)
}

async fn handle_stream(
    State(st): State<Arc<ProxyState>>,
    Query(q): Query<StreamQuery>,
    req_headers: HeaderMap,
) -> Response {
    if q.t != st.token {
        return (StatusCode::FORBIDDEN, "invalid session token").into_response();
    }
    if q.u == "probe" {
        let mut h = HeaderMap::new();
        h.insert("Access-Control-Allow-Origin", HeaderValue::from_static("*"));
        return (StatusCode::BAD_REQUEST, h, "probe ok").into_response();
    }

    let parsed = match url::Url::parse(&q.u) {
        Ok(u) if u.scheme() == "http" || u.scheme() == "https" => u,
        _ => return (StatusCode::BAD_REQUEST, "invalid url").into_response(),
    };
    // Защита от рекурсивной петли в самого себя
    if parsed.host_str() == Some("127.0.0.1") && parsed.port() == Some(st.port) {
        return (StatusCode::FORBIDDEN, "loopback self-call blocked").into_response();
    }

    let is_range_req = req_headers.contains_key("range");
    let mut upstream_req = st.client.get(parsed.as_str()).header("Accept", "*/*");
    if let Some(r) = req_headers.get("range") {
        upstream_req = upstream_req.header("Range", r);
    } else {
        // Для живых потоков без Range просим сервер присылать названия песен ICY
        upstream_req = upstream_req.header("Icy-MetaData", "1");
    }

    let upstream = match upstream_req.send().await {
        Ok(res) => res,
        Err(_) => return (StatusCode::BAD_GATEWAY, "upstream unreachable").into_response(),
    };

    let status = StatusCode::from_u16(upstream.status().as_u16()).unwrap_or(StatusCode::OK);
    let metaint: usize = if !is_range_req {
        upstream
            .headers()
            .get("icy-metaint")
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.parse::<usize>().ok())
            .unwrap_or(0)
    } else {
        0
    };

    let mut out_headers = HeaderMap::new();
    out_headers.insert("Access-Control-Allow-Origin", HeaderValue::from_static("*"));
    out_headers.insert("Cache-Control", HeaderValue::from_static("no-store"));
    for name in ["content-type", "content-length", "accept-ranges", "content-range"] {
        if metaint > 0 && name == "content-length" {
            continue;
        }
        if let Some(val) = upstream.headers().get(name) {
            if let Ok(hv) = HeaderValue::from_bytes(val.as_bytes()) {
                out_headers.insert(name, hv);
            }
        }
    }
    if !out_headers.contains_key("content-type") {
        out_headers.insert("content-type", HeaderValue::from_static("audio/mpeg"));
    }

    // Если сервер не шлёт ICY-вставки — пробрасываем байты напрямую с нулевым оверхедом
    if metaint == 0 {
        let stream = upstream.bytes_stream();
        return (status, out_headers, Body::from_stream(stream)).into_response();
    }

    // Потоковый демультиплексор ICY: вырезает метаданные и отправляет чистый звук в <audio>
    let app_handle = st.app.clone();
    let stream_url = q.u.clone();
    let mut byte_stream = upstream.bytes_stream();
    let mut buf = BytesMut::with_capacity(32_768);
    let mut audio_until_meta = metaint;
    let mut reading_meta_len: Option<usize> = None;

    let clean_audio_stream = async_stream::stream! {
        while let Some(chunk_res) = byte_stream.next().await {
            let chunk = match chunk_res {
                Ok(c) => c,
                Err(e) => { yield Err::<Bytes, std::io::Error>(std::io::Error::other(e)); break; }
            };
            buf.extend_from_slice(&chunk);

            loop {
                if let Some(meta_len) = reading_meta_len {
                    if buf.len() < meta_len { break; }
                    let meta_bytes = buf.split_to(meta_len);
                    if meta_len > 0 {
                        let raw = String::from_utf8_lossy(&meta_bytes).trim_end_matches('\0').to_string();
                        if let Some(title) = extract_stream_title(&raw) {
                            let _ = app_handle.emit("icy-meta", IcyMetaPayload {
                                stream_url: stream_url.clone(),
                                raw_title: title,
                            });
                        }
                    }
                    reading_meta_len = None;
                    audio_until_meta = metaint;
                } else if audio_until_meta > 0 {
                    if buf.is_empty() { break; }
                    let take = buf.len().min(audio_until_meta);
                    let audio_part = buf.split_to(take).freeze();
                    audio_until_meta -= take;
                    yield Ok(audio_part);
                } else {
                    if buf.is_empty() { break; }
                    let len_byte = buf.split_to(1)[0] as usize;
                    reading_meta_len = Some(len_byte * 16);
                }
            }
        }
    };

    (status, out_headers, Body::from_stream(clean_audio_stream)).into_response()
}

fn extract_stream_title(raw: &str) -> Option<String> {
    let marker = "StreamTitle='";
    let start = raw.find(marker)? + marker.len();
    let rest = &raw[start..];
    let end = rest.find("';").unwrap_or(rest.len());
    let clean = rest[..end].trim();
    if clean.is_empty() { None } else { Some(clean.to_string()) }
}
```

---

### 6.2. Вариант Б — Electron (Node.js + `contextBridge` + Castlabs AAC)

В Electron архитектура делится на три строго изолированных слоя: `electron/main.ts` (системный процесс Node.js), `electron/preload.ts` (узкий типизированный мост) и существующий фронтенд `src/`.

#### Безопасный `electron/preload.ts`
```ts
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("pocketDesktop", {
  getGatewayConfig: () => ipcRenderer.invoke("pr:gateway-config"),
  windowControl: (action: "minimize" | "maximize" | "close-to-tray" | "mini-widget") =>
    ipcRenderer.invoke("pr:window-control", action),
  publishMediaState: (payload: unknown) => ipcRenderer.send("pr:media-state", payload),
  pickMusicFolder: () => ipcRenderer.invoke("pr:pick-folder"),
  onIcyMeta: (cb: (ev: unknown) => void) => {
    const listener = (_: unknown, data: unknown) => cb(data);
    ipcRenderer.on("pr:icy-meta", listener);
    return () => ipcRenderer.removeListener("pr:icy-meta", listener);
  },
  onNativeCommand: (cb: (cmd: unknown) => void) => {
    const listener = (_: unknown, cmd: unknown) => cb(cmd);
    ipcRenderer.on("pr:command", listener);
    return () => ipcRenderer.removeListener("pr:command", listener);
  },
});
```

#### Суперспособность Electron — прозрачная инъекция CORS без проксирования для HTTPS/HLS потоков (`electron/main.ts`)
Для потоков `HLS (.m3u8)` с сотнями `.ts`/`.m4s` сегментов в Electron даже не нужно гонять сегменты через локальный сокет — достаточно снять CORS-блокировку прямо в сетевом стеке Chromium для окна приложения:
```ts
import { session } from "electron";

export function installAudioCorsBypass() {
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const headers = { ...details.responseHeaders };
    // Удаляем конфликтующие дубликаты регистров заголовка ACAO
    for (const k of Object.keys(headers)) {
      if (k.toLowerCase() === "access-control-allow-origin") {
        delete headers[k];
      }
    }
    headers["Access-Control-Allow-Origin"] = ["*"];
    headers["Access-Control-Expose-Headers"] = ["Content-Length, Content-Range, Accept-Ranges, icy-name, icy-br"];
    callback({ responseHeaders: headers });
  });
}
```
А для классических потоков Icecast используется перенесённый `api/stream.ts` на `127.0.0.1:0` ради извлечения `Icy-MetaData: 1`. Для полной поддержки радиостанций в `AAC+` в `package.json` сборки Electron указывается `electronDownload.mirror = "https://github.com/castlabs/electron-releases/releases/download/v"`.

---

### 6.3. Вариант В — Wails (Go + `net/http` + `ServeContent`)

На Go весь локальный медиа-шлюз, раздача локальных гигабайтных `.flac` с мгновенной перемоткой (`206 Partial Content`) и проксирование `archive-file` укладываются в поразительно чистый и компактный код за счёт стандартной библиотеки `net/http`:

```go
package proxy

import (
	"crypto/rand"
	"encoding/hex"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"sync"
)

type Gateway struct {
	Port         int
	Token        string
	AllowedPaths sync.Map // Белый список разрешённых пользователем файлов и музыкальных папок
}

func StartGateway() (*Gateway, error) {
	raw := make([]byte, 24)
	_, _ = rand.Read(raw)
	gw := &Gateway{Token: hex.EncodeToString(raw)}

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	gw.Port = ln.Addr().(*net.TCPAddr).Port

	mux := http.NewServeMux()
	mux.HandleFunc("/local-audio", gw.handleLocalAudio)
	// + /stream (с парсером icy-metaint) и /archive-file (кратность 2352 байта)

	go http.Serve(ln, mux)
	return gw, nil
}

// Мгновенная потоковая отдача локального FLAC/MP3 с поддержкой HTTP Range (206 Partial Content) без копирования в ОЗУ!
func (g *Gateway) handleLocalAudio(w http.ResponseWriter, r *http.Request) {
	if r.URL.Query().Get("t") != g.Token {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	cleanPath := filepath.Clean(r.URL.Query().Get("path"))
	if !g.isPathAllowed(cleanPath) {
		http.Error(w, "file not authorized by user", http.StatusForbidden)
		return
	}
	f, err := os.Open(cleanPath)
	if err != nil {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	defer f.Close()
	stat, err := f.Stat()
	if err != nil || stat.IsDir() {
		http.Error(w, "invalid file", http.StatusBadRequest)
		return
	}
	w.Header().Set("Access-Control-Allow-Origin", "*")
	http.ServeContent(w, r, stat.Name(), stat.ModTime(), f)
}
```

---

## Глава 7. Оконная система, Кастомный Titlebar, Системный Трей и Плавающий Мини-Виджет

Чтобы Pocket Radio ощущался не «открытым в окне веб-сайтом», а органичным продолжением macOS Sequoia, Windows 11 и современного Linux, интерфейс адаптируется на трёх уровнях.

### 7.1. Бесшовная шапка окна (`DesktopTitlebar.tsx`)
В веб-версии приложение начинается сразу с верхнего края viewport. В нативном приложении стандартная серая системная рамка окна разрушила бы эстетику **Tint UI** и полноэкранного плеера **Stage** с живыми шейдерами.

1. **На macOS (`titleBarStyle: "Overlay"`, `hiddenTitle: true`):**
   - Нативные кнопки управления окном («светофоры» Закрыть / Свернуть / Развернуть) рендерятся самой macOS поверх левого верхнего угла приложения на координатах `(16px, 16px)`.
   - При `platform.os === "macos"` левый сайдбар (`Shell.tsx`) и шапка полноэкранного `Stage.tsx` автоматически получают CSS-отступ `padding-top: 28px` под светофоры, а свободная верхняя полоса `36px` помечается атрибутом `data-tauri-drag-region` (`-webkit-app-region: drag`), чтобы окно можно было тянуть за любое свободное место шапки и разворачивать двойным кликом.
   - При переходе в настоящий Fullscreen (`F` в `Stage`) отступ под светофоры плавно обнуляется.
2. **На Windows 11 и Linux (`decorations: false`):**
   - Рисуется ультратонкий нативный компонент `DesktopWindowControls` (`—`, `□`, `×`) в правом верхнем углу окна, автоматически наследующий `--ink`, `--surface` и прозрачность стеклянной темы `[data-dynbg="on"]`.
   - На Windows 11 включаются аппаратно скруглённые углы окна DWM (`DWMWA_WINDOW_CORNER_PREFERENCE = DWMWCP_ROUND`) и системная подложка `Mica`, когда динамический WebGL-фон отключён.

### 7.2. Поведение при закрытии и Системный Трей (Menu Bar)
В «Настройки → Плеер» добавляется нативная секция **«Поведение окна»**:
- Тумблер **«Сворачивать в системный трей при закрытии окна»** *(включён по умолчанию)*;
- Тумблер **«Запускать Pocket Radio вместе с системой (свёрнутым в трей)»**.

**Динамическое меню иконки в трее (обновляется реактивно при смене трека или избранного):**
```text
┌──────────────────────────────────────────────┐
│ 🟢 Сейчас: Friendship — Toby Fox             │  (клик копирует название в буфер обмена)
│    Источник: Плейлист «Deltarune OST»        │
├──────────────────────────────────────────────┤
│ ⏸  Пауза                        Ctrl+Alt+P   │
│ ⏭  Следующая                    Ctrl+Alt+→   │
│ ⏮  Предыдущая                   Ctrl+Alt+←   │
│ 🔖 Сохранить трек из эфира      Ctrl+Alt+S   │
│ 🎲 Удиви меня (случайная волна)              │
├──────────────────────────────────────────────┤
│ ★  Избранные станции                      ▸  │ ──► [Быстрый запуск топ-10 любимых станций]
│ 🌧  Фоновый эмбиент                        ▸  │ ──► [Дождь / Костёр / Ночной поезд / Космос]
│ 🌙 Таймер сна                             ▸  │ ──► [15 мин / 30 мин / 45 мин / 60 мин / Выкл]
├──────────────────────────────────────────────┤
│ 🪟 Показать мини-капсулу поверх окон         │
│ 📻 Развернуть Pocket Radio                   │
│ ⏻  Выйти полностью                Ctrl+Q     │
└──────────────────────────────────────────────┘
```
*Бонус эргономики на Windows и Linux:* прокрутка колёсика мыши прямо над иконкой Pocket Radio в трее (или клик средней кнопкой мыши для Play/Pause) регулирует громкость плеера без единого открытия окна!

### 7.3. Второе окно: Плавающий виджет «Мини-капсула» (`Always-on-Top`)
В `src/design/player/MiniPlayer.tsx` уже создан идеальный компактный режим капсулы с вращающейся пластинкой обложки (`compact === true`). В десктопном приложении рядом с кнопкой сворачивания панели появляется иконка **`Pin / Picture-in-Picture` («Вынести поверх окон»)**:
- Главное окно плавно скрывается в трей, а на экране появляется крошечное безрамочное прозрачное окно `336 × 68 px` с `alwaysOnTop: true`, `skipTaskbar: true` и запоминанием координат на мониторе.
- Внутри мини-окна:
  - вращающийся винил с текущей обложкой (или живая подложка текущей выбранной WebGL-сцены в эко-режиме `Tier 1`);
  - бегущая строка `Название трека · Станция`;
  - кнопки `Play/Pause`, `Следующая`, быстрое сердечко `В закладки` и возврат в полное окно;
  - плавное изменение громкости вращением колеса мыши над капсулой.

---

## Глава 8. Интеграция с Медиа-Центром ОС и Глобальные Горячие Клавиши

### 8.1. Нативный системный медиа-протокол (вместо ограниченного браузерного `navigator.mediaSession`)
В браузере `navigator.mediaSession` конкурирует с десятками открытых вкладок YouTube/Telegram — стоит открыть в браузере короткий ролик, и аппаратная клавиша `Play/Pause` на клавиатуре или наушниках AirPods перехватывается вкладкой браузера, переставая управлять радио!

В нативном приложении мы регистрируем **прямую системную медиа-сессию уровня ОС**:
- **Windows 10/11:** `SystemMediaTransportControls` (`SMTC`) — карточка с обложкой во всплывающем центре быстрых настроек `Win+A` и на экране блокировки.
- **macOS:** `MPNowPlayingInfoCenter` + `MPRemoteCommandCenter` — виджет в Центре управления macOS, на клавишах `F7 / F8 / F9` и управление касанием наушников AirPods.
- **Linux:** шина D-Bus `org.mpris.MediaPlayer2.pocketradio` (`MPRIS2`) — нативная интеграция с топ-баром GNOME, виджетом KDE Plasma, Waybar/Polybar и утилитой `playerctl`.

### 8.2. Глобальные сочетания клавиш (работают поверх любых программ и игр)
Настраиваются пользователем в «Настройки → Плеер → Глобальные клавиши» (по умолчанию не конфликтуют с системными биндами):

| Действие | Сочетание по умолчанию | Поведение |
| :--- | :--- | :--- |
| **Пауза / Воспроизведение** | Системная клавиша `MediaPlayPause` + `Ctrl+Alt+Space` | Мгновенный старт/стоп эфира или трека |
| **Следующая станция / трек** | `MediaTrackNext` + `Ctrl+Alt+Right` | Шаг вперёд по очереди каталога или плейлиста |
| **Предыдущая станция / трек** | `MediaTrackPrev` + `Ctrl+Alt+Left` | Шаг назад |
| **Сохранить играющую песню** | `Ctrl+Alt+S` | Записывает текущий `meta.title` + `station.name` в «Сохранённые треки» (`SavedTracks`) и показывает тихое системное уведомление |
| **Громкость плеера ±5%** | `Ctrl+Alt+Up` / `Ctrl+Alt+Down` | Меняет громкость именно Pocket Radio, не трогая общую громкость ОС и игры! |
| **Показать / скрыть мини-капсулу** | `Ctrl+Alt+M` | Мгновенно вызывает или прячет плавающий виджет поверх окон |

---

## Глава 9. Нативная Локальная Фонотека («Живые папки»), Аудиовывод и Вечный Офлайн

### 9.1. Эволюция локальных файлов: нулевое копирование и «Живые папки» (`Watched Folders`)
В текущей веб-версии (`src/lib/localFiles.ts`) пользователь выбирает файлы через браузерный диалог, после чего они копируются блобами в `Cache API` под адресом `https://local.pocket-radio.invalid/<id>`, а при синхронизации между устройствами помечаются бейджем *«На другом устройстве — привязать»*.

В нативном приложении мы сохраняем полную обратную совместимость с облачной синхронизацией плейлистов, но радикально ускоряем работу на ПК:
1. **Прямое чтение с диска (`Zero-Copy Playback`):**
   - В объект `PlaylistItem.local` добавляется опциональное поле `nativePath?: string` + отпечаток файла `(size, mtime, audioHash)`.
   - Файл остаётся лежать там, где он лежит у пользователя (`D:\Music\Deltarune OST\034 Friendship.flac`), занимая **0 байт** дополнительного места в кэше приложения!
   - Если пользователь перенёс свой плейлист через облачный аккаунт со смартфона или другого ПК, достаточно указать корневую папку музыки `~/Music` — нативный сопоставитель по `(имя файла + длительность + размер)` **автоматически привяжет сразу сотни треков за 0.3 секунды** вместо ручного выбора!
2. **Автоматически отслеживаемые папки (`Watched Folders`):**
   - В «Плейлисты» и «Настройки → Данные» добавляется список подключённых папок музыки.
   - Нативный индексатор (`lofty` на Rust / `music-metadata` на Node / `dhowden/tag` на Go) в пуле потоков сканирует **10 000 треков быстрее чем за 2 секунды**, извлекая теги `Title`, `Artist`, `Album`, `TrackNumber`, `Genre`, точную длительность и сжимая уникальные обложечные арты на уровне альбомов (1 обложка на альбом вместо дублирования в каждом треке!).
   - Системный вотчер (`notify` / `ReadDirectoryChangesW` / `FSEvents` / `inotify`) следит за папкой в реальном времени: скачали новый альбом в папку — он сам появился в вашей медиатеке Pocket Radio.

### 9.2. Надёжное файловое Офлайн-хранилище (`NativeOfflineStore`)
Скачанные для прослушивания в дороге выпуски подкастов и альбомы с `Internet Archive` (`src/lib/offline.ts`) переносятся из эфемерного браузерного `Cache API` в реальную директорию на диске:
- Путь по умолчанию: `<AppDataDir>/offline-media/` (с возможностью выбрать любой другой диск в «Настройки → Без интернета», например внешний SSD или карту памяти!).
- Атомарная докачка (`.part` файл с поддержкой возобновления обрыва связи по `Range` → атомарный `rename` по завершении).
- Кнопка **«Показать файл в Проводнике / Finder»** в меню любого скачанного трека.

### 9.3. Выбор конкретного аудиоустройства вывода (`Audio Sink Selector`)
В модальном окне «Звук и эквалайзер» (`EqualizerModal.tsx`) на десктопе появляется выпадающий список **«Устройство вывода»**:
- Через `navigator.mediaDevices.enumerateDevices()` (тип `"audiooutput"`) и `AudioContext.setSinkId(deviceId)` / `HTMLMediaElement.setSinkId(deviceId)` пользователь может жестко направить звук Pocket Radio, например, на внешний USB-ЦАП или Bluetooth-колонку, в то время как системные уведомления и звонки остаются в гарнитуре.
- При отключении наушников срабатывает слушатель `devicechange` — плеер аккуратно ставится на паузу (как на смартфонах!), чтобы музыка внезапно не заиграла на всю комнату из динамиков ноутбука.

---

## Глава 10. Графика WebGL 2.0 и Аппаратный Энерго-Губернатор на Десктопе и Ноутбуках

Все четыре WebGL-сцены Pocket Radio (*Жидкая Аврора*, *Пульсар*, *Неоновый ландшафт*, *Виниловый резонанс*) уже спроектированы с 4 ступенями качества (`QualityTier 0..3`), лимитами DPR и заморозкой скрытой вкладки. На десктопе мы доводим их работу до уровня нативного игрового движка:

### 10.1. Специфика графических бэкендов по операционным системам
1. **Windows 10/11 (`WebView2` / Chromium ANGLE → Direct3D 11):**
   - Поддержка WebGL 2.0 (`#version 300 es`, `fwidth`, FBO Gaussian Bloom) — **близка к 100%**.
   - Для ноутбуков с гибридной графикой (Intel/AMD iGPU + дискретная NVIDIA RTX): в настройках WebGL контекста для фонового режима `shell` можно передавать `powerPreference: "low-power"`, чтобы фоновая визуализация работала на энергоэффективной встроенной графике, **не будя дискретную видеокарту NVIDIA** и не раскручивая вентиляторы ноутбука!
2. **macOS (`WKWebView` → WebKit ANGLE → Apple Metal):**
   - На чипах Apple Silicon (`M1/M2/M3/M4`) с единой памятью шейдеры WebGL 2.0 транслируются напрямую в **Metal** и выдают стабильные **120 FPS (ProMotion)** при потреблении менее 1.2 Вт энергии!
3. **Linux (`WebKitGTK` на Wayland и X11):**
   - Известная особенность Linux: на комбинации проприетарного драйвера NVIDIA + Wayland старые версии `WebKitGTK` могут артефачить с DMA-BUF.
   - **Автоматическая защита при старте бинарника на Linux (в `main.rs` / `main.go` до инициализации окна):**
     ```rust
     #[cfg(target_os = "linux")]
     fn configure_linux_graphics() {
         // Если обнаружена видеокарта NVIDIA на Wayland и пользователь не переопределил переменную,
         // включаем безопасный режим композитинга WebKitGTK против чёрного экрана.
         if std::env::var("WAYLAND_DISPLAY").is_ok()
             && std::path::Path::new("/proc/driver/nvidia/version").exists()
             && std::env::var("WEBKIT_DISABLE_DMABUF_RENDERER").is_err()
         {
             std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
         }
     }
     ```

### 10.2. Четырёхконтурный нативный Энерго-Губернатор (`0.0% GPU` в фоне)
Мы связываем `DynamicBackground.tsx` с системными событиями ОС через `platform.subscribeWindowState`:

| Состояние окна и питания ОС | Поведение WebGL-движка (`DynamicBackground`) | Поведение звукового движка (`player.ts` + EQ) |
| :--- | :--- | :--- |
| **Окно активно на экране, питание от сети** | Полная частота монитора (`60–120 FPS`), `Tier 3 (Высокое)` | Полный граф Web Audio + `AnalyserNode` (`liveFft: true`) |
| **Ноутбук работает от батареи (< 30% заряда) или включён режим Энергосбережения ОС** | Автоматический потолок `30–45 FPS` и переход на `Tier 1 (Эко)` (отключение тяжёлых FBO Bloom) | Полное качество звука и эквалайзера без изменений |
| **Окно полностью перекрыто другим окном (`NSWindowOcclusionState` / свернуто в панель задач)** | **Мгновенная глубокая заморозка `0 FPS`** + вызов `player.setVisualAnalyserWanted(false)` (отключается расчёт БПФ!) | Только декодирование потока и AudioWorklet эквалайзера (`< 0.4% CPU`) |
| **Приложение свёрнуто в Системный Трей / экран ПК заблокирован** | **Строго `0 FPS`, `0.0% GPU`**, отвязка промежуточных текстур FBO (`releaseAllFbos()`) для освобождения видеопамяти VRAM | Беспрерывное воспроизведение эфира + реакция на медиа-клавиши |

---

## Глава 11. Облачная Синхронизация, Системный Keychain и Deep Links (`pocketradio://`)

### 11.1. Бесшовная связка «Веб-сайт ↔ Десктоп ↔ Смартфон»
Текущая подсистема синхронизации (`src/lib/sync.ts`, `syncDocs.ts`, `syncPrefs.ts`, `auth/`) уже синхронизирует каталог станций, плейлисты, избранное, историю и настройки оформления `Appearance` (включая новые сцены `terrain` и `vinyl`!).
В нативном приложении:
1. В `.env.production` сборки зашиваются те же публичные ключи облака (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`), что и на Vercel.
2. **Хранение токенов авторизации в защищённом системном хранилище ОС:** вместо открытого `localStorage` рефреш-токен аккаунта дублируется в **Windows Credential Locker** / **macOS Keychain** / **Linux Secret Service (`libsecret`)** — даже при очистке кэша WebView пользователь остаётся авторизованным.
3. Пользователь может начать слушать выпуск подкаста или альбом *Deltarune OST* в браузере на работе, а вечером открыть десктопное приложение дома — и карточка «Продолжить» на «Главной» подхватит точную секунду остановки!

### 11.2. Протокол `pocketradio://` и файловые ассоциации ОС
Приложение регистрирует в ОС кастомную URI-схему `pocketradio://` и типы файлов `.m3u`, `.m3u8`, `.pls`:
- На сайте `pocket-radio-iota.vercel.app` в модальном окне «Поделиться станцией» (`Share.tsx`) рядом с QR-кодом появляется кнопка **«Открыть в приложении Pocket Radio»** (`pocketradio://play?url=...&name=...`).
- Двойной клик по любому скачанному в интернете файлу радиоплейлиста `station.m3u` или `listen.pls` в Проводнике Windows или Finder на macOS мгновенно открывает Pocket Radio и запускает импорт станций через существующий `src/lib/m3u.ts`!

---

## Глава 12. Модель Безопасности и Защита Периметра (Security & CSP)

Нативное приложение имеет доступ к файловой системе и локальной сети ОС, поэтому безопасность проектируется по принципу **Zero Trust к внешним данным** (названиям радиостанций из каталогов, `.m3u`-файлам, тегам `ICY`, обложкам и ответам сторонних API).

1. **Криптографическая защита локального шлюза `127.0.0.1:<port>`:**
   - На многопользовательской ОС или при открытии вредоносного сайта в обычном браузере чужая веб-страница могла бы попытаться просканировать порты `127.0.0.1` и обратиться к локальному шлюзу приложения.
   - **Защита:** при каждом запуске генерируется 256-битный случайный `sessionToken` (`crypto::rand`), который передаётся во фронтенд только через закрытый IPC-канал и никогда не светится во внешних запросах. Без совпадения токена шлюз не отдаёт даже заголовков.
2. **Белый список путей файловой системы (`Path Capability Allowlist`):**
   - Эндпоинт `/local-audio` в локальном шлюзе **никогда не открывает произвольный путь из URL-параметра**! Он сверяет канонизированный путь (`fs::canonicalize`, с защитой от симлинков и `../`) со списком папок и файлов, которые пользователь явно выбрал через системный диалог ОС (`AllowedPaths`). Попытка подсунуть в чужом `.m3u` строку `file:///etc/passwd` или `C:\Windows\win.ini` жёстко блокируется.
3. **Строгий `Content-Security-Policy` окна приложения:**
   ```text
   default-src 'self';
   script-src 'self';
   style-src 'self' 'unsafe-inline';
   img-src 'self' data: blob: https: http://127.0.0.1:*;
   media-src 'self' blob: https: http://127.0.0.1:*;
   connect-src 'self' https: http://127.0.0.1:* wss://*.supabase.co;
   worker-src 'self' blob:;
   object-src 'none';
   ```
   Выполнение любых удалённых скриптов (`eval`, внешние CDN-скрипты) полностью заблокировано на уровне движка WebView — даже если внешний каталог радиостанций вернёт вредоносную разметку, XSS-эксплуатация и выход в IPC невозможны.

---

## Глава 13. Выход на Мобильные Платформы (Android и iOS через Tauri v2)

Если в качестве базового фреймворка выбран **Tauri v2**, тот же самый проект `src-tauri/` командами `npx tauri android init` и `npx tauri ios init` открывает путь в **Google Play**, **RuStore**, **F-Droid / APK** и **App Store**:

1. **Настоящее фоновое воспроизведение при выключенном экране (главная боль мобильных браузеров!):**
   - На **Android**: подключается тонкий Kotlin-плагин Tauri с **`MediaSessionService` (`Foreground Service` типа `mediaPlayback`)** + системная шторка уведомления с обложкой и кнопками `Prev / Play / Next` и `WakeLock` на сетевой буфер — Android больше никогда не «убьёт» радио через 5 минут после блокировки экрана!
   - На **iOS**: в `Info.plist` активируется `UIBackgroundModes = ["audio"]` и настраивается `AVAudioSessionCategoryPlayback`, благодаря чему эфир, плейлисты и фоновый шум дождя продолжают играть при заблокированном iPhone и выводятся на **Dynamic Island** и экран блокировки.
2. **Готовность мобильного UI в текущем коде Pocket Radio:**
   - У вас **уже реализованы** мобильная нижняя навигация, свайп-шторки (`Modal mobile="sheet"`), блокировка программного ползунка под аппаратные качельки громкости (`src/lib/deviceVolume.ts`) и учёт `env(safe-area-inset-top/bottom)` под «чёлку» и жестовую полосу!

---

## Глава 14. Сборка, Подпись Кода (Code Signing), Нотаризация и Автообновления

Чтобы пользователи при скачивании Pocket Radio не пугались синих/красных окон блокировки ОС, настраивается стандартный конвейер доверия и обновлений.

### 14.1. Матрица форматов пакетов и подписей по ОС

| Платформа | Форматы пакетов | Подпись и снятие предупреждений ОС |
| :--- | :--- | :--- |
| **Windows 10 / 11** (`x64`, `ARM64`) | **NSIS `.exe`** (быстрый установщик с автодокачкой WebView2 при необходимости), **`.msi`** (для корпоративных ПК) и **`Portable .exe`** | Облачная подпись через **Azure Trusted Signing** (~$9.99/мес, мгновенно снимает экран *Windows Defender SmartScreen* без покупки дорогого физического USB EV-токена!) или SignPath для open-source. |
| **macOS 12+** (`Universal` `.dmg` + `.app`) | Единый **`Pocket-Radio-Universal.dmg`** (содержит нативный машинный код и для `M1–M4`, и для `Intel`) | Сертификат **Apple Developer ID Application** + автоматическая отправка в `xcrun notarytool` + `stapler` прямо в GitHub Actions (проходит *Gatekeeper* с первого клика). |
| **Linux** (`x64`, `ARM64`) | **`.deb`** (Ubuntu/Debian/Mint), **`.rpm`** (Fedora/RHEL), **`.AppImage`** (запуск на любом дистрибутиве без установки) + **Flatpak (Flathub)** | GPG-подпись репозитория/пакетов + публикация манифеста `io.pocketradio.App` в каталог **Flathub** (установка в 1 клик из центра приложений GNOME Software / KDE Discover и на **Steam Deck**!). |

### 14.2. Бесшовное Автообновление в 1 клик
1. При сборке каждого релиза в GitHub Releases автоматически генерируется манифест `latest.json`, подписанный приватным ключом **Ed25519** (`TAURI_SIGNING_PRIVATE_KEY` — даже при компрометации хостинга подменить бинарник невозможно, клиент проверяет криптоподпись до запуска обновления).
2. Приложение тихо проверяет `latest.json` через 15 секунд после старта и раз в 12 часов.
3. В разделе **«Настройки → Устройство»** (и маленькой точкой на иконке настроек) появляется аккуратная карточка в стиле Tint UI:
   > **Доступно обновление Pocket Radio 1.2.0** — *Скачано в фоне (6.4 МБ). Нажмите «Перезапустить», когда закончите слушать.*
   При перезапуске автоматически сохраняется игравшая станция/трек и секунда воспроизведения (`player.restore()`).

### 14.3. Умная кнопка скачивания на самом сайте `pocket-radio`
На веб-сайте (в модальном окне установки и в «Настройки → Устройство») вместо сухой подсказки про браузерный ярлык добавляется блок **«Нативное приложение Pocket Radio»**:
- По `navigator.userAgentData` / `navigator.userAgent` сайт сам определяет ОС посетителя и показывает главную кнопку **«Скачать для Windows (6.8 МБ)»** / **«Скачать для macOS»** / **«Скачать для Linux»**, а чуть ниже — раскрывающийся список всех остальных платформ со ссылкой на последний GitHub Release!

---

## Глава 15. Готовый CI/CD Конвейер Релизов в GitHub Actions

Ниже приведён полный готовый конфигурационный файл `.github/workflows/release-desktop.yml` (на примере **Tauri v2**), который автоматически собирает, подписывает и выкладывает инсталляторы под все три десктопные ОС при создании git-тега вида `v1.0.0`.

```yaml
name: Release Pocket Radio Desktop

on:
  push:
    tags:
      - "v*.*.*"
  workflow_dispatch:

permissions:
  contents: write

jobs:
  publish-desktop:
    strategy:
      fail-fast: false
      matrix:
        include:
          - platform: windows-latest
            args: ""
          - platform: macos-latest
            args: "--target universal-apple-darwin"
          - platform: ubuntu-22.04
            args: ""

    runs-on: ${{ matrix.platform }}

    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Setup Node.js 22
        uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm

      - name: Install Rust stable toolchain
        uses: dtolnay/rust-toolchain@stable
        with:
          targets: ${{ matrix.platform == 'macos-latest' && 'aarch64-apple-darwin,x86_64-apple-darwin' || '' }}

      - name: Rust Cargo cache
        uses: Swatinem/rust-cache@v2
        with:
          workspaces: "./src-tauri -> target"

      - name: Install Linux system dependencies (WebKitGTK & GStreamer audio codecs)
        if: matrix.platform == 'ubuntu-22.04'
        run: |
          sudo apt-get update
          sudo apt-get install -y \
            libwebkit2gtk-4.1-dev \
            libappindicator3-dev \
            librsvg2-dev \
            patchelf \
            libasound2-dev \
            libdbus-1-dev

      - name: Install frontend dependencies & run TypeScript check
        run: |
          npm ci
          npm run typecheck

      - name: Build, sign & publish Tauri bundles to GitHub Release
        uses: tauri-apps/tauri-action@v0
        env:
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
          TAURI_SIGNING_PRIVATE_KEY: ${{ secrets.TAURI_SIGNING_PRIVATE_KEY }}
          TAURI_SIGNING_PRIVATE_KEY_PASSWORD: ${{ secrets.TAURI_SIGNING_PRIVATE_KEY_PASSWORD }}
          VITE_SUPABASE_URL: ${{ secrets.VITE_SUPABASE_URL }}
          VITE_SUPABASE_ANON_KEY: ${{ secrets.VITE_SUPABASE_ANON_KEY }}
          # Для подписи и нотаризации macOS (активируется при добавлении секретов Apple Developer)
          APPLE_CERTIFICATE: ${{ secrets.APPLE_CERTIFICATE }}
          APPLE_CERTIFICATE_PASSWORD: ${{ secrets.APPLE_CERTIFICATE_PASSWORD }}
          APPLE_SIGNING_IDENTITY: ${{ secrets.APPLE_SIGNING_IDENTITY }}
          APPLE_ID: ${{ secrets.APPLE_ID }}
          APPLE_PASSWORD: ${{ secrets.APPLE_PASSWORD }}
          APPLE_TEAM_ID: ${{ secrets.APPLE_TEAM_ID }}
        with:
          tagName: v__VERSION__
          releaseName: "Pocket Radio v__VERSION__"
          releaseBody: "Нативные установщики Pocket Radio для Windows, macOS и Linux + манифест автообновления."
          releaseDraft: true
          prerelease: false
          args: ${{ matrix.args }}
```

---

## Глава 16. Поэтапная Дорожная Карта (Roadmap), Риски и Матрица Приёмки (QA)

Разработка разбита на **7 независимых инкрементальных фаз**, после каждой из которых и веб-версия на Vercel, и десктопная сборка остаются полностью рабочими и готовыми к релизу.

### 16.1. Календарно-модульный план работ

| Фаза | Название этапа | Ключевые задачи и изменяемые модули | Трудоёмкость | Результат на выходе |
| :-: | :--- | :--- | :-: | :--- |
| **Фаза 1** | **Абстракция `PlatformBridge` во фронтенде** | Создание `src/platform/{types,index,webBridge}.ts`; перевод `/api/stream`, `/api/archive-file`, `/api/radio-browser`, `/api/radio-garden` на методы моста; исправление ловушки `/connectivity.txt` и отключение `sw.js` в нативной среде. | **1 день** | Веб-версия проходит 100% тестов без изменений поведения; фронтенд полностью готов к подключению любого из 3 движков. |
| **Фаза 2** | **Нативное ядро + Локальный Медиа-Шлюз (`ICY` + `Range`)** | Инициализация `src-tauri/` (или `electron/` / `wails/`); запуск loopback-шлюза `127.0.0.1:0` с сессионным токеном; парсер `icy-metaint` → живые названия песен в эфире; прокси `archive-file` (`2352` байта), `radio-browser` и `radio-garden`. | **1.5 – 2 дня** | Работающее десктопное приложение: играют все станции мира и FLAC/CDDA, работает 10-полосный EQ и все 4 WebGL-сцены с реальным FFT! |
| **Фаза 3** | **Окно, Titlebar, Системный Трей и Энерго-Губернатор** | Кастомная шапка `DesktopTitlebar.tsx` (светофоры macOS + кнопки Win/Linux); сохранение размеров окна; живой системный трей (станции, эмбиент, сон); сцепка трея/перекрытия окна/батареи с заморозкой `0 FPS` в `DynamicBackground.tsx`. | **1.5 – 2 дня** | Полноценный фоновый десктопный радиоплеер с `0.0% GPU` в трее и потреблением ~55 МБ ОЗУ. |
| **Фаза 4** | **Медиа-Центр ОС и Глобальные Клавиши** | Подключение `SMTC` (Win), `MPNowPlayingInfoCenter` (macOS), `MPRIS2` (Linux); глобальные хоткеи `Play/Next/Volume` и глобальный хоткей сохранения трека из радиоэфира `Ctrl+Alt+S`; автопауза при выдёргивании наушников. | **1 день** | Управление радио с клавиатуры, наушников и системных виджетов поверх любых игр и программ. |
| **Фаза 5** | **Плавающая «Мини-капсула» (`Always-on-Top`)** | Второе компактное прозрачное окно `336×68 px` поверх всех окон на базе компактного режима `MiniPlayer.tsx`, синхронизация состояния и колеса громкости. | **1 день** | Элегантный настольный мини-виджет радио и винила в углу монитора. |
| **Фаза 6** | **«Живые папки» музыки, ЦАП-вывод и Вечный Офлайн** | Прямое воспроизведение FLAC/MP3 с диска без копирования в кэш; многопоточный сканер и вотчер папок `~/Music`; перенос скачанных подкастов/альбомов в папку на диске; выбор аудиовыхода `setSinkId`; ассоциация `.m3u/.pls` и `pocketradio://`. | **2 дня** | Полноценный настольный музыкальный комбайн для больших локальных коллекций FLAC и офлайна. |
| **Фаза 7** | **Иконки, Автоапдейтер, CI/CD и Витрина скачивания** | Генерация `.ico`/`.icns`/трей-иконок; настройка `updater` с Ed25519 подписью; запуск `.github/workflows/release-desktop.yml`; добавление умной кнопки скачивания под ОС пользователя на веб-сайте; *(опционально: сборка Android APK в Tauri v2)*. | **1 – 1.5 дня** | Автоматизированный выпуск подписанных установщиков под Windows, macOS и Linux по одному `git tag`. |

**Суммарная оценка реализации до полного продакшн-релиза (Desktop):** **~9–11 рабочих дней** (а минимально жизнеспособная версия с прокси, эквалайзером, треем и всеми 4 живыми сценами — Фазы 1–3 — собирается всего за **4–5 дней**!).

---

### 16.2. Карта рисков и инженерных контрмер

| Риск | Вероятность | Последствие | Заложенная в план контрмера |
| :--- | :-: | :--- | :--- |
| Радиостанция отдаёт поток по старому `http://` с нестандартным портом `:8000` и кривой кодировкой `Windows-1251` в тегах | Высокая | Блокировка Mixed Content или «кракозябры» в названии песни | Локальный шлюз забирает `http://:8000` нативно вне браузера, а декодер тегов прогоняет байты через эвристику кириллицы `fixText` (`src/lib/text.ts`). |
| У пользователя на Ubuntu не установлены кодеки `AAC+` / `FLAC` | Средняя | Молчание части потоков на Linux | Жёсткое включение зависимостей `gstreamer1.0-plugins-{good,bad,ugly,libav}` прямо в метаданные `.deb` и `.rpm` пакетов + проверка при первом старте. |
| Конфликт глобального хоткея с другой открытой программой в системе | Средняя | Ошибка регистрации при старте приложения | Регистрация каждого хоткея оборачивается в индивидуальный `try/catch` без падения старта + индикация статуса и смена комбинации в «Настройки → Плеер». |
| Чёрный экран WebGL в `WebKitGTK` на редких конфигурациях Linux Wayland + NVIDIA | Низкая | Пустой фон вместо шейдера | Автовыставление `WEBKIT_DISABLE_DMABUF_RENDERER=1` при старте на Linux +Wayland+NVIDIA и встроенный 2D Canvas фолбэк во всех 4 движках (`aurora`, `pulsar`, `terrain`, `vinyl`). |
| Антивирус / Windows SmartScreen ругается на новый неподписанный `.exe` | Высокая (без подписи) | Предупреждение «Неизвестный издатель» при установке | Подключение облачной подписи Azure Trusted Signing / SignPath в GitHub Actions на Фазе 7. |

---

### 16.3. Чек-лист приёмочного тестирования (QA Verification Matrix — 20 контрольных проверок)

Перед публикацией релиза `v1.0.0` сборка проходит обязательный прогон по следующим 20 пунктам:

1. **Веб-регрессия:** `npm run typecheck`, `npm run build` и деплой на Vercel работают идентично; `sw.js` регистрируется только в браузере и не регистрируется в нативном окне.
2. **Без-CORS радио + Эквалайзер:** включение станции без CORS-заголовков активирует 10-полосный `AudioWorklet` эквалайзер (`equalizerOn === true`) без переключения в `cors-bypass`.
3. **Реальный спектр всех 4 WebGL-сцен:** на любой радиостанции и FLAC-треке `AudioReactiveSampler` выставляет `liveFft: true` — сцены *Жидкая Аврора*, *Пульсар*, *Неоновый ландшафт* и *Виниловый резонанс* реагируют на реальные ударные и бас.
4. **Эфирные теги `ICY`:** на Icecast-потоках с `icy-metaint` при смене песни в эфире в течение `< 1 с` обновляется заголовок в `MiniPlayer`, `Stage`, системном трее и медиа-шторке ОС без щелчков в звуке.
5. **Кодеки:** успешно воспроизводятся потоки `MP3`, `AAC`, `HE-AAC v2 (aacp)`, `Ogg Vorbis`, `Opus`, `FLAC`, `HLS (.m3u8)` и образы `CDDA (.bin/.cue)` с Internet Archive.
6. **Перемотка (`HTTP Range`):** мгновенный сик на середину 60-минутного выпуска подкаста и 50-мегабайтного FLAC (и с Archive.org, и с локального диска) срабатывает менее чем за `250 мс`.
7. **Честный детектор интернета в авиарежиме:** при физическом отключении Wi-Fi/Ethernet `connectivity.ts` в течение `1.5 с` фиксирует потерю сети (не обманываясь локальным `connectivity.txt`!) и запускает сценарий `resilience.ts` (предложение офлайн-плейлиста или фонового эмбиента).
8. **Сворачивание в трей:** нажатие `×` скрывает окно в системный трей без обрыва звука; клик по иконке трея мгновенно возвращает окно в прежней позиции и на прежнем мониторе.
9. **Нулевая нагрузка GPU в фоне:** при сворачивании окна в трей диспетчер задач ОС фиксирует **0.0% GPU** у процесса Pocket Radio в течение 5 минут непрерывного воспроизведения.
10. **Плавающая мини-капсула:** переключение в режим мини-виджета открывает окно `Always-on-Top` поверх полноэкранного браузера/IDE; колесо мыши плавно меняет громкость.
11. **Медиа-центр ОС и наушники:** нажатие аппаратной кнопки паузы на клавиатуре / Bluetooth-наушниках управляет Pocket Radio, даже когда в обычном браузере открыта вкладка с видео.
12. **Глобальное сохранение песни:** нажатие `Ctrl+Alt+S` из другого окна сохраняет текущую песню эфира в `SavedTracks`.
13. **Локальная папка музыки (`Zero-Copy`):** подключение папки со 100+ файлами `.flac`/`.mp3` индексирует теги и обложки без увеличения размера кэша приложения; добавление нового файла в папку автоматически отображается в плейлисте.
14. **Офлайн-загрузки на диске:** скачанный альбом остаётся доступным после перезагрузки ПК и полной очистки временного кэша WebView.
15. **Выбор аудиовыхода:** переключение устройства вывода в окне звука переводит поток с колонок на наушники налету без перезапуска трека.
16. **Светлая и тёмная темы + палитры:** переключение системной темы ОС в режиме «Системная» плавно перекрашивает интерфейс, кастомный Titlebar и шейдеры.
17. **Единственный экземпляр (`Single Instance`):** повторный запуск ярлыка или двойной клик по файлу `.m3u` не открывает второе окно с двойным звуком, а фокусирует уже запущенный плеер и импортирует станции в него.
18. **Безопасность локального шлюза:** прямой запрос `curl http://127.0.0.1:<port>/stream?u=...` из терминала без секретного токена сессии получает `403 Forbidden`.
19. **Облачная синхронизация:** вход в аккаунт синхронизирует избранное, плейлисты и выбранную сцену динамического фона с веб-версией `pocket-radio-iota.vercel.app`.
20. **Автообновление:** при наличии новой подписанной версии в релизе приложение скачивает пакет в фоне, проверяет подпись Ed25519 и корректно перезапускается с сохранением игравшей станции.
