// После vite build: список хешированных ассетов → dist/manifest-assets.json.
// Service Worker читает его на install и кладёт всю оболочку в precache (аудит №3).
import { readdirSync, writeFileSync, existsSync } from "node:fs";
const dir = "dist/assets";
if (!existsSync(dir)) {
  console.warn("inject-sw-precache: dist/assets не найден — пропускаю");
  process.exit(0);
}
const files = readdirSync(dir)
  .filter((f) => /\.(js|css|woff2)$/.test(f))
  .map((f) => `/assets/${f}`);
writeFileSync("dist/manifest-assets.json", JSON.stringify(files));
console.log(`inject-sw-precache: ${files.length} ассетов в манифесте precache`);
