# Ревизия «машин»: буферы, истории, ретраи — и единое решение

Дата: 2026-12-05 · HEAD `8890b64` · только аудит, код не тронут.

Кодовой обвес накопился из трёх источников: доменные фичи (DVR-эфир, офлайн), аудиты доступности (№10/23/30/46), и анти-хрупкость (каскады, предохранители). Каждый кусок по-своему разумен, но паттерны дублируются в 3–4 вариантах и местами конфликтуют. Ниже — полный инвентарь, конкретные кривости и план сведения к трём ядрам.

---

## 1. Инвентарь машин

### A. «Машина времени» навигации — `src/lib/appHistory.ts` (~215 строк)
Ядро: свой стек `NavStep {undo, redo, overlay, stale}` поверх браузерной истории (pushState-записи `prApp/pr`), курсор, root-hint «ещё раз нажмите, чтобы выйти» (debounce 1.5с), подписки для кнопок назад/вперёд.

**Клиенты — 4 разных паттерна одного и того же:**

| Клиент | Паттерн | overlay? | redo? |
|---|---|---|---|
| `Modal.tsx:68` | useEffect: pushStep(close) + **свой слушатель `pr:tabchange`** | false | нет |
| `Stage.tsx:187` | копипаста Modal-паттерна | false | нет |
| `Discover.tsx:1071` | копипаста (undo = show(null)) | false | нет |
| `Playlists.tsx:201,210` | копипаста ×2 (закрыть лист / секцию) | false | нет |
| `App.tsx:163` глобус | **ручной ref-механизм** (globeStep.current, openGlobe/closeGlobe) | true | есть |
| `useTabNav` | вкладки через pushStep + `closeOverlaySteps()` | — | есть |
| `useForwardState` | хук-обёртка «состояние = шаг истории» | — | — |

### B. Сетевые машины — 6 политик там, где по смыслу одна

1. `connectivity.ts` — детектор интернета: heartbeat `/connectivity.txt` → внешние generate_204, таймауты 1.2/3.5с.
2. `resilience.ts` (501 строка) — реакция на потерю: quiesce, режимы «вернуться/остаться/спросить», эмбиент-фолбэк.
3. `player.ts` `retryLive/retryPlaylistTrack` (~:2366–2550) — свой бэкофф `liveBackoff`, токены `my/token`, guard-таймеры, тост-дедуп ключом `player-skip`.
4. `radiobrowser.ts` — каскад rbGet L1 прокси → L2 резервный origin → L3 race зеркал → L4 stale-кэш (safeStorage, свой формат ts) + Discover L5 запасной эфир.
5. `ErrorBoundary.tsx` — `reloadOnceForStaleChunk`: sessionStorage-предохранитель с окном 20с (ещё один одноразовый ретрай).
6. `sw.js` — навигации network-first + shell-кэш (третий кэш-слой наряду с rbGet-stale и офлайн-библиотекой).

Хороший прецедент: `netGuard.ts` — серверные правила уже сведены в один файл для двух рантаймов (Node/Vercel + CF Pages) с комментарием «раньше дублировались в двух расходящихся копиях».

### C. Аудио-буферы
- `delayBuffer.ts` (650) — вторая «машина времени»: DVR-кольцо 90с в MediaSource + кольцо сжатых фреймов для мгновенного распознавания трека. Доменная машина, сложная, но самосогласованная.
- `player.ts` (3007, 20 таймеров) — attach/teardown, priming, HLS, fallback-станция, watchDog «поток завис».
- `ambient.ts` — эмбиент как последний фолбэк.

### D. Жизненный цикл оверлеев (двойная машина — источник вчерашнего фриза)
- `App.tsx:82 useLatchedOpen` ×7 (`eqEverOpen`, `formEverOpen`, …) — lazy-mount оверлеев.
- `Modal.tsx` — собственная машина `present/closing/dy` + 280мс анимация + модульный счётчик inert + overflow + focus-trap + drag-жест.
- `Stage.tsx` — своя реализация модалки, не Modal.

---

## 2. Конкретные кривости

1. **Закрытие слоёв при смене вкладки существует ДВАЖДЫ.** Ядро умеет: `closeOverlaySteps()` помечает overlay-шаги stale перед записью вкладки. Но шаги Modal/Stage/Discover/Playlists создаются с `overlay=false`, поэтому ядро их не трогает — вместо этого Modal слушает глобальный event `pr:tabchange` (единственный слушатель в кодовой базе!), Stage и остальные — не слушают ничего. Результат зависит от того, какой слой как создан.
2. **Глобус — третий паттерн**: в App.tsx вручную ref+pushStep+dropStep и собственная обработка stale, хотя это ровно тот же «оверлей с redo», который должен делать хук.
3. **redo есть только у глобуса и вкладок**; модалки/листы его не имеют — «вперёд» после закрытия модалки системной кнопкой работает по-разному для разных слоёв.
4. **Мёртвый код**: `useForwardState` не используется ни разу.
5. **Три кэша-слоя с разными форматами**: sw.js shell (Cache API), rbGet stale (safeStorage, ts внутри), офлайн-библиотека (idb). Никто не знает друг о друге; SW network-first может выдать свежий HTML со старым бандлом → именно отсюда был класс «протухших чанков».
6. **Политики ретрая расходятся**: player (бэкофф-массив + токены), rbGet (каскад слоёв), ErrorBoundary (окно 20с), probe (жёсткий 9с), connectivity (1.2/3.5с). Общих констант нет — каждый настроен отдельно, суммарные ожидания в худшем сценарии не считал никто.
7. **Двойная машина жизни модалки**: App держит `everOpen`-латч, Modal держит `present/closing`. Стык двух машин — место вчерашнего фриза root.inert (фикс `8890b64`). Stage при этом вообще вне системы.

---

## 3. Единое решение — три ядра вместо лоскутного

### K1. `history-kernel`: один хук регистрации слоёв
```ts
// appHistory.ts
useOverlayStep(open: boolean, close: () => void, opts?: { redo?: () => void })
```
- Хук сам: pushStep при open → dropStep при программном close → очистка при unmount → overlay:true всегда → redo опционально.
- `pr:tabchange` **удаляется**: смену вкладки закрывает ядро через closeOverlaySteps → вызывает close() каждого открытого слоя. Один механизм вместо двух.
- Перевод: Modal, Stage, глобус (минус 20 ручных строк в App), Discover, Playlists×2. Удалить useForwardState.
- Проверка: существующие спеки back-navigation + globus + новый тест «смена вкладки закрывает все слои при любом паттерне».

### K2. `overlay-kernel`: один жизненный цикл оверлея
```ts
// design/ui/overlayKernel.ts
useOverlayLifecycle(open, onClose) → { present, closing, bindDrag, panelRef, focusProps }
```
- Единая машина: present/closing/280мс, inert-счётчик (уже модульный после `8890b64`), body-overflow, focus-trap/возврат фокуса, Esc-стек, шаг истории из K1.
- Modal становится тонкой обёрткой над ядром; **Stage переводится на тот же движок** (визуально остаётся своим).
- Проверка: freeze2-репро + acct-freeze + race-test + поиск-джорни.

### K3. `net-kernel`: один пайплайн устойчивой загрузки
```ts
// lib/net/resilientFetch.ts
resilientFetch(url, { layers, staleKey, ttl, timeout, signal, onVia })
staleCache  — единый формат (safeStorage, ts+ttl), один на приложение
backoff     — единые паузы/лимиты, consumed by player.retryLive
onceGuard   — одноразовые предохранители (ErrorBoundary, root-hint) вместо личных sessionStorage-ключей
```
- rbGet L1–L4 и Discover L5 становятся декларацией слоёв над одним движком; recognize/nowplaying — те же слои.
- `connectivity` остаётся единственным детектором; `resilience.ts` — единственным «что делать при потере»; player перестаёт держать собственные константы пауз.
- SW: добавить заголовок-версию сборки в shell-кэш и `pr.chunkReloadAt`-согласование, чтобы HTML/бандл не расходились (отдельный маленький шаг, не в первую итерацию).
- Проверка: rbGet 4xx-устойчивость (спеки), live ACAO/x-rb-mirror, offline-playlists.

### Не трогаем (доменные машины, самосогласованы): delayBuffer DVR, sync/syncBus, ambient, dynamicBg, netGuard (уже унифицирован).

---

## 4. Порядок работ

| Этап | Объём | Риск | Проверки |
|---|---|---|---|
| 1. K1 history-kernel | ~150 строк изм., −40 мёртвых | низкий | back-nav 11 + globus + новый таб-тест |
| 2. K2 overlay-kernel | ~250 строк | средний | freeze/race/acct-репро + поиск-джорни |
| 3. K3 net-kernel | ~300 строк, player точечно | средний | rb-спеки + offline-playlists + live-замеры |
| 4. SW/бандл-согласование | ~50 строк | низкий | ручной прогон обновления |

Каждый этап — отдельный коммит, откат независим.
