# Changelog

Формат — по мотивам Keep a Changelog; версия = `VERSION` сервис-воркера (`public/sw.js`), т.к. деплой на CF Pages привязан к пушу в `main`.

## v30 — 15.12.2026

### Changed
- Стартовый чанк: 401 → 365 KB raw (125 → 116 KB gz). Цепочка `playlists → podcasts → sources → radiobrowser` разорвана: `countryName`/`languageName` вынесены в `lib/regionNames.ts` (Intl.DisplayNames), `podcasts` в `refreshFollow` грузится динамически, `sources` берёт `Found` только как тип.
- Модалки `StationForm`, `StationMenu`, `AddStationChooser`, `OfflineOfferModal`, `PlaylistPicker`, `RecoveryOfferModal`, `AccountModal` — ленивые чанки (Station 14.6, Misc 7.1, Account 7.0 KB), монтируются по latched-гейту при первом открытии; загрузчики добавлены в idle-warm.
- `AuthModal` вынесен из `Account.tsx` в отдельный `modals/Auth.tsx` и остался статическим: на первом визите (`phase === "auth"`) он критичен и должен появляться сразу (гонка в тестах tint-ui). Общие `Pass`/`AvatarGridPicker`/`strength` — в `modals/accountBits.tsx`.

## v29 — 16.12.2026

### Changed
- Стартовый чанк: 523 → 401 KB raw (164 → 125 KB gz). Семена «Микса» вынесены в лёгкий `lib/feedSeeds.ts` (App больше не втягивает `infiniteFeed` → `archive.ts` 7% и `packs.ts` 4.7% в главный бандл); `sync`, `radiobrowser`, `starter`, `surprise` в App.tsx грузятся динамически по действию; `starter` дополнительно прогревается в idle-окне.
- Тест archive-cdda ждёт появления стартовых станций после ленивой загрузки starter (флейк после code-split).

### Fixed
- CF-зона `markow39.online`: `browser_cache_ttl` 14400 → 0 (Respect Existing Headers) — `/sw.js` снова отдаётся с `Cache-Control: no-cache` вместо `max-age=14400`; раньше браузер до 4 ч не видел новый SW и не подхватывал свежий билд.

## v28 — 15.12.2026

### Changed
- P5 (распил `player.ts`, 3113 → 2853 строки): выделены модули `src/lib/player/` — `types.ts` (типы состояния + `sameDelay`), `meta.ts` (`fetchMeta`/`fetchMetaViaApi`), `mediaSession.ts` (`setupMediaSession`/`updateMediaSession`), `stats.ts` (`PlayStats`: сессии, `totalSeconds`, события, `recordPlay`). Публичный фасад `lib/player.ts` не изменился (`player`, хуки, реэкспорт типов).
- Таймер сна: вместо постоянного 500-мс interval — один `setTimeout` до окна затухания (20 с), 500-мс тик только в эти последние 20 с.
- `updateMediaSession` не дёргает API при неизменном состоянии (дедуп по ключу).

## v27 — 15.12.2026

### Changed
- P2: волна `Ribbon` останавливает rAF-цикл, когда затухла на паузе (0 кадров/с вместо 60), и на скрытой вкладке; возобновляется при возврате/возобновлении.
- P3: HLS DVR-монитор тикает 1 раз/с (было 2), пропускает тики на скрытой вкладке и синхронизирует окно при возврате; значения округляются до 0.1 с (стор не шлёт лишние события).
- P4: позиция выпуска (`resumePos`) пишется в IndexedDB каждые 15 с (было 5 с), дополнительно — на паузе, при уходе со страницы, скрытии вкладки и переключении станции.

## v26 — 15.12.2026

### Changed
- P1-оптимизация плеера: буфер «Машины времени» (`delay`) вынесен из основного стора в отдельный (`subscribeDelay`/`getDelay`, хук `usePlayerDelay`) — тик ~1 раз/с больше не ре-рендерит всё дерево App. Замер: long tasks 30 с — 25 шт./1955 мс → 6 шт./400 мс; `set()` за 30 с — 22 → 3.
- `Engine.set()` не будит подписчиков, если все поля патча совпадают с текущими (no-op).
- `resilience.ts` и Settings читают буфер через `player.getDelay()`/`usePlayerDelay()`.

## v24 — 15.12.2026

### Added
- Мини-плеер: остаток таймера сна (🌙 14:59) в компактном и полном режимах.
- PWA-шорткаты: «Продолжить эфир» (`#continue`), «Лента» (`#feed`), «Планета» (`#globe`) + обработка hash в App.tsx.
- `preconnect` к api.audius.co / itunes.apple.com и dns-prefetch archive.org / api.openverse.org.

## v23 — 15.12.2026

### Added
- «Лента лучше и реальнее»: Audius `sort_method=popular` + genre-фильтр (вместо `relevant`), фильтр мусорных названий (type beat, free beat, remix pack, drum kit, for sale), `play_count` → `popularity`.
- Персональный «Микс для вас»: каждый 3-й шаг подмешивает жанр избранных/недавних станций (`buildPersonalSeeds`).
- Сортировка порции ленты: свежие выпуски выше, популярные треки выше.

### Changed
- Подпись «Audius · All rights reserved» → «Audius»; треки >20 мин отсекаются из ленты.

## v21 — 15.12.2026

### Added
- CI: job `test` — «ядро» Playwright-спек (text, sync-utils, stats-utils, equalizer-engine, player-timers, archive-cdda) на каждый push/PR с кэшем браузеров; `npm run lint` в job `check`.
- Живой ESLint: `eslint` + `typescript-eslint` + `eslint-plugin-react-hooks` в devDependencies, скрипт `lint`.

### Fixed
- 9 pre-existing ошибок линта (no-unused-expressions, prefer-const, неиспользуемые переменные).
- `tests/player-timers.spec.ts` переписан: старый падал (`expect(...).first is not a function`) — теперь проверяет идемпотентность `ensureTimers()`.

### Changed
- README: 26 спецификаций / ~116 тестов, описание CI-ядра.

## v20 — 15.12.2026

### Added
- **Папки каталога** (нативные, не плейлисты): тип `StationFolder`, settings-ключ `stationFolders` (`getStationFolders/createStationFolder/deleteStationFolder/foldStations`), членство `Station.groupIds?: string[]`; чипы папок в ленте быстрых фильтров со счётчиками; модал «Папки каталога» (создать/удалить/отфильтровать); «В папку» и «Из папки» в панели выбора; фильтр списка по папке.
- **Undo массового удаления**: удаление из Каталога без ConfirmDialog, но с тостом «Вернуть» (`deleteStationsReturn` + `restoreStations`).
- **Похожие станции** в Stage: вкладка «Похожие» (жанр ×3, теги, город ×2, страна; топ-8, без VOD).
- Подсказка «Зажмите карточку, чтобы выбрать несколько станций» — один раз на устройстве (`pr.hint.longpress`).

## v19 — 15.12.2026

### Added
- Тост «Продолжить: „{станция}“?» с кнопкой «Слушать» после перезагрузки (если «Автозапуск последней станции» выключен) — аудит H-4.

### Changed
- Один акцентный CTA: «＋ Добавить» в Каталоге стал тихой кнопкой (главный — «＋ Станция» в топбаре) — аудит H-3.
- Модалка входа: «Продолжить без аккаунта» — главная кнопка, форма входа — вторичная — аудит H-2.

## v18 — 15.12.2026

### Fixed
- Dev: `Engine.ensureTimers()` — интервалы статистики (10 c) и health-чек (5 c) переживают StrictMode/HMR-фейковый unmount (аудит H-1, M-2).
- SW: `icon-512.jpg` добавлен в PRECACHE — логотип в сайдбаре больше не бьётся офлайн (аудит M-1).
- Stage: шапка «Сейчас играет» показывает имя станции/трек, а не «Каталог» (аудит M-4); убран дубль «В ЭФИРЕ» рядом с LiveBadge (аудит M-3).
