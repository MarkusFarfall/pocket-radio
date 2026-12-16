// После vite build: список хешированных ассетов → dist/manifest-assets.json.
// Service Worker читает его на install и кладёт оболочку в precache (аудит №3).
//
// Аудит v34 (A5): в precache — только ОБОЛОЧКА, без которой приложение не откроется офлайн:
//   - входной чанк index-*.js и всё, что он импортирует статически (vendor-react / vendor-db /
//     vendor-twmerge / vendor-icons — их тянет сам index при загрузке);
//   - CSS;
//   - небольшие стартовые чанки, нужные и без сети (archive/packs — офлайн-аудиотека и подкасты).
// Всё остальное (Discover, Settings, Stats, Playlists, Stage, WorldGlobeView, Tracks, Catalog…)
// — ленивые экраны: их SW кэширует runtime-веткой по факту первого визита.
// Раньше в манифест попадало 37 файлов ≈ 472 КБ gz — при каждом обновлении версии SW заново
// качал все экраны, даже те, что пользователь никогда не открывает.
import { readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
const dir = "dist/assets";
if (!existsSync(dir)) {
  console.warn("inject-sw-precache: dist/assets не найден — пропускаю");
  process.exit(0);
}
// Тяжёлые ленивые модули: нужны только при первом HLS-потоке / глобусе / сцене.
const DEFER_PATTERNS = [/^vendor-hls-/, /^countries-/, /^DynamicBackground-/];

const files = readdirSync(dir).filter((f) => /\.(js|css|woff2)$/.test(f));
const indexJs = files.find((f) => /^index-.*\.js$/.test(f));

/** Статические импорты чанка: только `from"./x.js"` и `import"./x.js"` (карта деп __vite__mapDeps не в счёт). */
function staticImports(name) {
  const src = readFileSync(`${dir}/${name}`, "utf8");
  const out = new Set();
  const re = /(?:from|import)\s*"\.\/([A-Za-z0-9_.-]+\.(?:js|css|woff2))"/g;
  let m;
  while ((m = re.exec(src))) if (files.includes(m[1])) out.add(m[1]);
  return out;
}

const shell = new Set();
const queue = [];
const add = (f) => {
  if (!shell.has(f)) {
    shell.add(f);
    queue.push(f);
  }
};
for (const f of files) if (/^index-.*\.css$/.test(f)) add(f); // <link rel=stylesheet>
if (indexJs) add(indexJs);
// Стартовые чанки, нужные и без сети (офлайн-аудиотека/подкасты).
for (const f of files) if (/^(archive|packs)-.*\.js$/.test(f)) add(f);
// Транзитивное замыкание по статическим импортам: без них офлайн-запуск упадёт на import.
while (queue.length) {
  const cur = queue.shift();
  if (!cur.endsWith(".js")) continue;
  for (const dep of staticImports(cur)) add(dep);
}

const manifest = [...shell]
  .filter((f) => !DEFER_PATTERNS.some((re) => re.test(f)))
  .sort()
  .map((f) => `/assets/${f}`);
writeFileSync("dist/manifest-assets.json", JSON.stringify(manifest));

const raw = [...shell].reduce((sum, f) => sum + readFileSync(`${dir}/${f}`).length, 0);
console.log(
  `inject-sw-precache: ${manifest.length} файлов в precache (оболочка, ${Math.round(raw / 1024)} КБ raw); ` +
    `остальные ${files.length - manifest.length} — runtime-кэш SW по мере открытия экранов`
);
