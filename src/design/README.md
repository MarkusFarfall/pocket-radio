# Pocket Radio · дизайн «Tint»

Полностью новый визуальный слой для [pocket-radio](https://github.com/MarkusFarfall/pocket-radio): все 6 вкладок, 5 подразделов «Обзора», 6 разделов настроек,
более 15 модальных окон и новый плеер. Здесь **нет бизнес-логики** — только вид и движение. Этот файл — инструкция для агента, который будет переносить дизайн.

## Идея

| Принцип | Как выглядит |
|---|---|
| **Цвет приходит от станции.** Интерфейс нейтральный («бумага и чернила»), а акцент перетекает в оттенок играющей станции | одна CSS-переменная `--tint-h` (0–360), анимируемая через `@property`; переключили станцию — всё плавно перекрасилось |
| **Логотипы радио плохие (48–128 px) — и это учтено** | `ui/Cover.tsx`: логотип ≥ 220 px идёт на всю плитку; меньше — маленькая плашка нативного размера (растяжение ≤ ×2) поверх размытой копии самого логотипа; нет логотипа — значок или инициалы |
| **Плеер из двух состояний: «Остров» → «Сцена»** | `MiniPlayer` — парящая капсула; нажатие раскрывает `Stage` (clip-path вырастает из границ острова). Для эфира вместо перемотки живая **лента** (`Ribbon`), для подкастов — волна с перемоткой (`Waveform`) |
| **Без метафор FM** | никаких шкал, ручек, частот; вместо них — кольца, цветовые поля, крупная типографика |
| **Один язык на ПК и телефоне** | ПК: боковая панель со «ползущим» индикатором. Телефон: нижняя навигация (4 раздела + «Ещё»), шторки вместо окон, полноэкранные «страницы» для длинных форм |

Шрифты: **Onest** (интерфейс) + **Unbounded** (заголовки), оба с кириллицей. Иконки: `lucide-react` (как в старом проекте).

## Структура

```
src/design/                 ← переносится целиком
  design.css                ← точка входа стилей (tokens.css + components.css)
  tokens.css                ← цвета, шрифты, @property --tint-h, @theme для Tailwind v4
  components.css            ← кнопки/поля/чипы/переключатели, обложки, остров/сцена, все @keyframes
  fonts.css                 ← @font-face (только latin+cyrillic, см. комментарий в файле)
  theme.ts                  ← тема/акцент/скругления/размер/движение; setStationHue(); useAppearance()
  types.ts                  ← типы данных (поля 1-в-1 как в src/lib/types.ts старого проекта)
  contracts.ts              ← ViewProps, PlayerSnapshot, PlayerActions — граница «дизайн ↔ логика»
  nav.ts  util.ts  statsMath.ts
  ui/        primitives.tsx (Toggle, Chip, Segmented, Field, Select, SearchInput, Slider, PageHeader, SectionTitle, EmptyState,
                             SettingGroup/SettingRow, Marquee, Disclosure, Avatar, Logo, Eq…)
             Modal.tsx (Modal, ConfirmDialog, Toasts, toast)   Cover.tsx   Station.tsx (StationTile, StationRow)   Playlist.tsx   glyphs.ts
  shell/     AppShell.tsx (сайдбар, верхняя панель, нижняя навигация, слот плеера, MoreSheet, InstallBanner, OfflineBanner, DropOverlay)
  player/    MiniPlayer.tsx  Stage.tsx  EqualizerModal.tsx  bits.tsx (PlayPause, Ribbon, Waveform, LiveBadge)
  views/     Home  Catalog  Playlists  Discover (5 подразделов)  Stats  Settings (6 разделов)
  modals/    Station.tsx (StationForm, StationMenu)  Share.tsx (QrShow, QrScan, Shortcuts)  Account.tsx (AccountModal, AuthModal)  Misc.tsx (PlaylistPicker, OfflineOffer, RecoveryOffer)
src/demo/                   ← НЕ переносится: данные, симулятор плеера без звука, крошечные логотипы
src/App.tsx                 ← демо-обвязка: показывает, как подключать (используйте как образец)
```

## Перенос в старый проект — по шагам

1. **Зависимости**: `npm i lucide-react @fontsource-variable/onest @fontsource-variable/unbounded` (clsx и tailwind-merge уже есть; `src/utils/cn.ts` используется как есть).
2. **Скопируйте `src/design/`** в старый проект.
3. **Стили**. В `src/index.css`: `@import "tailwindcss";` затем `@import "./design/design.css";`. Старые переменные темы/палитры (`themes.ts`, `uiStyle.ts`, `app-designs.css`, `premium-designs.css`, `player-*.css`, `home*.css`, `sidebar.css`…) больше не нужны.
   **Имена токенов совпадают** со старыми (`bg surface surface-2 ink muted line accent ok bad`, `font-display`), поэтому классы вроде `bg-surface text-muted border-line` продолжат работать. Добавились `tint`, `tint-ink`, `tint-soft`, `tint-strong`, `warn`.
   Шрифты: оставьте `fonts.css` (подключается из `design.css`… добавьте `@import "./fonts.css";` в `design.css`, если собираете в один файл) **или** замените двумя `import "@fontsource-variable/…"` в `main.tsx`.
4. **Тема до первой отрисовки**: скрипт в `index.html` (тот же ключ `localStorage["radio.theme"]`: light | dark | system). В `main.tsx` вызовите `initTheme()`.
   Старые ключи `pr.appDesign`, `pr.uiv`, `pr.tv`, `pr.playerAppearance` можно удалить: единый источник — `theme.ts`.
5. **Каркас**. В `App.tsx` замените ветки `classic / studio / ExperienceShell / premium` одним `<AppShell …>` (см. демо `src/App.tsx`).
   Контент вкладок рендерите как раньше (в старом проекте вкладки монтируются лениво и хранят `scrollTop` — сохраните это; у `AppShell` есть `mainRef`).
6. **Плеер**: `PlayerUI.tsx` (`MiniPlayer`, `DockPlayer`, `FullPlayer`) → `MiniPlayer` (слот `player` в `AppShell`) + `Stage` (портал). Адаптер ниже.
7. **Вкладки и окна** — по таблице соответствия. Пропсы сохранены (`ViewProps`, `onPlay`, `onMore`…); данные, которые раньше брались хуками внутри, теперь приходят пропсами.
8. **Вызовите `setStationHue(hueOf(station.name))`** при смене станции (и `null`, если плеер пуст) — иначе интерфейс не перекрашивается.

### Таблица соответствия

| Старый файл | Новый |
|---|---|
| `components/ui.tsx` (`Modal, Toasts, Toggle, Chip, Field, SectionTitle, inputCls, btnPrimary, btnGhost`) | `design/ui/Modal.tsx`, `design/ui/primitives.tsx` — **те же имена и сигнатуры** |
| `components/Cover.tsx` | `design/ui/Cover.tsx` (`<Cover s={station} size={56} />` — тот же вызов) |
| `components/StationCard.tsx`, `StationItem.tsx`, `DesktopRows.tsx` | `ui/Station.tsx` → `StationTile`, `StationRow` |
| `components/PlayerUI.tsx` | `player/MiniPlayer.tsx`, `player/Stage.tsx`, `player/bits.tsx` |
| `components/EqualizerPanel.tsx` | `player/EqualizerModal.tsx` (только вид; состояние подключить к `player.equalizer`) |
| `components/StationForm.tsx`, `StationMenu.tsx` | `modals/Station.tsx` |
| `components/Share.tsx`, `Shortcuts.tsx` | `modals/Share.tsx` |
| `components/AccountUI.tsx`, `AvatarPicker.tsx`, `AuthScreen.tsx` | `modals/Account.tsx` |
| `components/PlaylistPicker.tsx`, `OfflineOffer.tsx` | `modals/Misc.tsx` |
| `components/InstallBanner.tsx`, `FallbackBanner.tsx`, file-drop overlay из `App.tsx`, шторка «Ещё» | `shell/AppShell.tsx` |
| `views/Home.tsx` (+ `HomeHub`, `PremiumHome`, `ExperienceHome`, `desktop/HomeStudio`) | `views/Home.tsx` |
| `views/Catalog.tsx` | `views/Catalog.tsx` |
| `views/Playlists.tsx` | `views/Playlists.tsx` |
| `views/Discover.tsx` + `views/discover/*` | `views/Discover.tsx` |
| `views/Stats.tsx` | `views/Stats.tsx` |
| `views/Settings.tsx` + `views/settings/*`, `OfflineSection`, `PlayerAppearanceSection`, `StyleSection`, `PaletteSection`, `AppDesignSection` | `views/Settings.tsx` (оформление — `theme.ts`) |
| `desktop/*`, `ExperienceShell`, `PremiumLayout`, `AppLayout` | удаляются: заменены `AppShell` |

### Адаптеры (что чем заменить)

```ts
// usePlayer() + useTime() → PlayerSnapshot
const s = usePlayer(); const t = useTime();
const snapshot: PlayerSnapshot = {
  station: s.station, status: s.status, meta: s.meta, volume: s.volume, muted: s.muted, isLive: s.isLive,
  position: t.position, duration: t.duration, sleepAt: s.sleepAt,
  queue: s.queue.map(id => stationById(id)).filter(Boolean),          // «Далее»
  history: s.history, fromCache: s.fromCache, preview: !stations.some(x => x.id === s.station?.id),
  sourceLabel: s.sourceContext?.label, equalizerOn: s.equalizer.enabled,
};
const actions: PlayerActions = { toggle: player.toggle, next: player.next, prev: player.prev, seekBy: player.seekBy, seekTo: player.seek,
  setVolume: player.setVolume, toggleMute: player.toggleMute, setSleep: m => player.setSleep(m && m * 60_000), toggleFavorite: …, retry: player.retry };
```

| Демо (`src/App.tsx`, `src/demo/*`) | В реальном проекте |
|---|---|
| `useState(STATIONS)` + `toggleFav` | `useStations()`, `db.setFavorite`, `db.removeStations` … |
| `PLAYLISTS`, `onSave/onDelete/onMoveItem…` | `usePlaylists()`, `lib/playlists.ts` |
| `makeSessions()`, `EVENTS`, `SAVED_TRACKS` | `useSessions()`, `useSavedTracks()`, play events из `db` |
| `PACKS`, `WEB_RESULTS`, `SHOWS`, `COLLECTIONS`, `M3U_CATALOGS`, `AMBIENT_SCENES` (импортируются из `demo/data.ts` в `Discover.tsx`, `Settings.tsx`, `Misc.tsx`) | `lib/packs.ts`, `lib/radiobrowser.ts`, Apple Podcasts, `lib/archive.ts`, `lib/ambient.ts` — **замените импорты на реальные источники** |
| `user`, `AuthModal.onDone`, `AccountModal.onChange` | `useAuth()` |
| Тумблеры в `Settings` (`useState`) | существующие `appPrefs`, `player.set…`, `syncPrefs` |
| `online` + пилюля «Онлайн» (клик в демо переключает офлайн) | `useOnline()`; клик убрать (`onOnlineClick`) |

### Что в дизайне — заглушка (нужно подключить)

- `modals/Share.tsx → QrPattern` — **узор, не настоящий QR**. Подставьте вашу генерацию (`qrcode`), размер/контейнер не меняются.
- `EqualizerModal` хранит значения локально — подключите к `player.equalizer` (формат `gainsDb[10]`, `preampDb`, `autoHeadroom` совпадает).
- `Stats` считает всё из `sessions` в `statsMath.ts` (простая арифметика). Можно оставить или отдать готовые модели из `lib/statsInsights.ts` — разметка графиков не зависит от источника.
- `Modal` в старом проекте закрывается системной кнопкой «назад» (`pushStep/dropStep`) и событием `pr:tabchange` — **перенесите эти эффекты** в новый `Modal` (они изолированы в одном `useEffect`).
- Горячие клавиши, `useFileDrop`, `initBackNav`, восстановление позиции скролла вкладок — остаются старыми; в демо они упрощены.

## Токены и классы

**Цвет**: `--bg --surface --surface-2 --ink --muted --line --ok --bad --warn` (светлая/тёмная — класс `.dark` на `<html>`).
**Tint**: `--tint-h` → `--tint` (заливка), `--tint-ink` (текст на заливке), `--tint-soft` (спокойный фон), `--tint-strong`, `--accent` (текст/иконки акцентного цвета).
**Форма**: `--rs` (0.5 / 1 / 1.5) масштабирует скругления; `--r-card`, `--r-ctl`.
**Классы**: `btn btn-ink|tint|ghost|soft|danger|danger-solid btn-sm|lg|icon|pill`, `input`, `chip (is-on)`, `tag (tag-tint|ok|bad)`, `switch`, `seg`, `card`, `card-hover`, `eyebrow`, `kbd`, `art` (обложка), `hero`/`hero-soft` (цветные карточки; задайте `--h`), `rings-bg`, `island`, `stage`, `eqbars`, `skeleton`, `range`, `rise` (появление с задержкой `--i`), `page-enter`.
**Атрибуты на `<html>`**: `data-motion="on|off"` («меньше анимаций»; также уважается `prefers-reduced-motion`), `data-art="rings|drift|still"` (движение обложки в плеере).

## Каталог движения

Перетекание цвета станции (`@property`) · «ползущий» индикатор навигации (сайдбар) и пилюля (низ) · остров → сцена (clip-path из границ острова, жест «потяни вниз» на телефоне) ·
кольца/дрейф вокруг обложки · живая лента эфира (rAF, амплитуда плавно гаснет на паузе) · play⇄pause морфинг · бегущая строка длинных названий · пружинные переключатели и сегменты ·
шторки с жестом закрытия · каскадное появление списков · счётчики и столбцы в статистике · карта года/ритм недели · скелетоны в поиске · сканирующая линия в QR.

## Запуск демо

`npm run dev` / `npm run build`. Подсказки: нажмите «Слушать» на главной; клик по пилюле «Онлайн» имитирует потерю и возврат сети; в «Настройках → Без интернета» есть кнопки обоих окон;
клавиши `?`, `A`, `1…6`, пробел работают как в оригинале; перетащите любой файл в окно — покажется оверлей импорта.
`scripts/make-logos.mjs` генерирует крошечные PNG-логотипы (48–96 px) для демо — чтобы проверять дизайн на «плохих» иконках.
