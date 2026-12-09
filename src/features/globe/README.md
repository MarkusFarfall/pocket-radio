# Глобус эфира (Interactive World Radio Map)

Самодостаточный модуль для раздела «Обзор» Pocket Radio. Ничего не знает про ваш плеер, БД и тему —
вся связь через один интерфейс `GlobeHostAdapter` (`types.ts`).

```
features/globe/
  index.ts                 lazy-вход: WorldGlobeView = React.lazy(...)
  WorldGlobeView.tsx       оркестратор: движок + данные + UI + клавиатура + экспедиции
  types.ts                 GlobeHostAdapter, GlobeStation, Hub …
  useThemeTokens.ts        читает --tint / --tint-2 / --bg-0 и плавно перекрашивает глобус
  engine/
    globeEngine.ts         WebGL2: сфера (ray-sphere в шейдере), instanced-города, trackball, fly-to, оверлей
    shaders.ts             GLSL: день/ночь dot(n, sunDir), атмосфера (Fresnel), сетка, звёзды
    geometry.ts            TopoJSON → equirect-текстура (OffscreenCanvas) + детальный тайл при зуме
    math.ts                кватернионы, положение Солнца (NOAA)
  data/
    world-hubs.json        предсобранный слепок (~1 560 городов, ≈190 КБ gzip)
    hubs.ts                HubIndex: поиск с автодополнением, жанровые маски
    field.ts               веса по фильтрам + кластеризация в «созвездия» (2 уровня)
    stationsApi.ts         Radio Browser: зеркала/failover, фильтр живых HTTPS, сортировка по «живости»
    idbCache.ts            IndexedDB-кэш на 24 часа (легко заменить на Dexie)
    time.ts                локальное время города по IANA-таймзоне, время суток
  ui/                      SearchBox (ARIA combobox), Controls (чипы, экспедиции, HUD), CityCard
scripts/build-world-hubs.mjs   сборка world-hubs.json (GeoNames + Radio Browser + Wikidata)
```

## Подключение

```bash
npm i world-atlas          # данные карты (110m + 50m), попадают только в ленивый чанк
```

```tsx
const WorldGlobeView = lazy(() => import("@/features/globe/WorldGlobeView"));

<Suspense fallback={<GlobeSkeleton />}>
  <WorldGlobeView
    host={{
      play: (station, origin) => player.play(...),   // кроссфейд — на стороне вашего плеера
      togglePlay, nowPlaying, status,                // 'idle' | 'buffering' | 'playing' | 'paused' | 'error'
      isSaved, toggleSave,                           // каталог (Dexie)
      savedHubIds, weekHubIds,                       // Set<number> по geonameId — «Мои точки» (Stats)
      onRecognize,                                   // опционально
      getLevel,                                      // опционально: 0..1 из AnalyserNode → пульс «под бит»
    }}
    fullscreen={fs}
    onToggleFullscreen={toggleFs}
    onSceneHint={({ kind, genre, city }) => dynamicBG.setScene(...)}   // опционально
  />
</Suspense>
```

Контейнер должен иметь высоту (`h-full`/`absolute inset-0`) — глобус заполняет родителя и следит за ResizeObserver.

### Токены темы
Глобус читает из CSS: `--tint` (основной), `--tint-2` (вторичный), `--bg-0` (фон сцены). Достаточно, чтобы DynamicBG
менял их на `<html>` (или диспатчил `window.dispatchEvent(new Event("pocket:tint"))`). Если зарегистрировать их через
`@property` (см. `src/index.css`), смена сцены станет плавным CSS-переходом.

### Идентичность станции
`GlobeStation.id` = URL потока (`url_resolved`). Он одинаков в слепке и в ответе Radio Browser, поэтому «играет сейчас»
и «в каталоге» корректно работают до и после обогащения. `uuid` — дополнительно, если нужен для статистики кликов.

## Обновление слепка городов

```bash
node scripts/build-world-hubs.mjs     # нужна сеть; кэш в .cache/hubs
```

Скрипт: скачивает GeoNames `cities1000`, все живые HTTPS-станции Radio Browser, привязывает станции к ближайшему
крупному городу, **отбрасывает координаты-заглушки** (центроиды стран/штатов — много станций в одной точке без города рядом),
добирает станции без `geo_lat` по полю `state`, подтягивает русские названия из Wikidata (P1566) и пишет компактный JSON.

## Производительность и доступность

- Сфера — аналитически во фрагментном шейдере (идеально гладкий край на любом DPI), города — один `drawArraysInstanced`.
- Частота кадров: взаимодействие/перелёт — полная, вращение/пульс — 30, покой — 15; вкладка вне экрана — 0 (IntersectionObserver).
- `prefers-reduced-motion`: нет автовращения и пульса, перелёты сокращены.
- Клавиатура: `←↑→↓` перелёт к ближайшему городу, `Enter` — эфир, `Пробел` — пауза, `+/−` — масштаб, `R` — случайная волна,
  `N` — следующий город (кругосветка), `/` — поиск, `F` — полный экран, `?` — справка, `Esc` — закрыть.
- Холст — `role="application"` с `aria-live`-анонсами выбранного города; поиск — ARIA combobox.

## Ограничения
- HLS (`.m3u8`) в демо-плеере не воспроизводится — такие станции отфильтрованы. В Pocket Radio они пойдут через ваш ленивый `hls.js`:
  уберите `&hls=0` из запросов в `stationsApi.ts` и фильтр `hls !== 1` в `playable()`.
- Реальный анализ сигнала для пульса невозможен для потоков без CORS-заголовков — поэтому по умолчанию пульс симулируется,
  а при наличии `getLevel()` в адаптере подключается настоящий уровень.
