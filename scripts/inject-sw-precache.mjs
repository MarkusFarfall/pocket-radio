// После vite build: список хешированных ассетов → dist/manifest-assets.json.
// Service Worker читает его на install и кладёт всю оболочку в precache (аудит №3).
import { readdirSync, writeFileSync, existsSync } from "node:fs";
const dir = "dist/assets";
if (!existsSync(dir)) {
  console.warn("inject-sw-precache: dist/assets не найден — пропускаю");
  process.exit(0);
}
// Аудит v2 S1: hls.js (593КБ), геометрия стран (756+108КБ) и движок динамического фона
// нужны только при первом HLS-потоке/глобусе/сцене — в precache не попадают, кэшируются
// SW-ом по мере запроса (fetch-ветка /assets/*), офлайн работает после первого использования.
const DEFER_PATTERNS = [/^vendor-hls-/, /^countries-/, /^DynamicBackground-/];
const files = readdirSync(dir)
  .filter((f) => /\.(js|css|woff2)$/.test(f))
  .filter((f) => !DEFER_PATTERNS.some((re) => re.test(f)))
  .map((f) => `/assets/${f}`);
writeFileSync("dist/manifest-assets.json", JSON.stringify(files));
console.log(`inject-sw-precache: ${files.length} ассетов в манифесте precache (тяжёлые ленивые — runtime-кэш)`);
