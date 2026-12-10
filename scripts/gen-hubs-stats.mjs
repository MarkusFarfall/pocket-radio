// Билд-скрипт (аудит №28): из world-hubs.json (~1.5 МБ) делает hubs-stats.json (~2 КБ):
// три цифры витрины + топ-14 городов. Главная больше не качает весь слепок ради подписи,
// а воркер hubWorker не нужен вовсе (вторые 195 КБ gzip исчезают).
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
const raw = JSON.parse(readFileSync("src/features/globe/data/world-hubs.json", "utf8"));
let stations = 0;
const rows = [];
for (const r of raw.hubs) {
  const [, , , nameEn, nameRu, ccI, tzI, count] = r;
  stations += count;
  rows.push({ name: nameRu || nameEn, cc: raw.cc[ccI], tz: raw.tz[tzI], count });
}
rows.sort((a, b) => b.count - a.count);
const top14 = rows.slice(0, 14).map((x) => ({ name: x.name, tz: x.tz, count: x.count }));
const countries = new Set(rows.map((r) => r.cc)).size;
mkdirSync("public/data", { recursive: true });
writeFileSync("public/data/hubs-stats.json", JSON.stringify({ cities: raw.hubs.length, countries, stations, top14 }));
console.log(`gen-hubs-stats: cities=${raw.hubs.length} countries=${countries} stations=${stations}`);
