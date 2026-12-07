import { draftToStation } from "./db";
import { registerClick, searchStations } from "./radiobrowser";
import { player } from "./player";
import type { Station } from "./types";

export interface SurpriseResult {
  pick: Station;
  queue: string[];
}

/**
 * Случайная станция со всего каталога Radio Browser: сервер сам отдаёт случайную страницу
 * (order=random, hidebroken=true), из неё берём случайную карточку. Остальные кандидаты идут
 * в очередь — если выбранная станция окажется мертва, плеер сам перешагнёт на следующую.
 * Каталог не лежит в библиотеке, поэтому регистрируем его как ephemeral — «Далее/Назад» работает.
 */
const cleanUrl = (u?: string) => (u ?? "").trim().replace(/\/+$/, "").toLowerCase();

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export async function surpriseFromCatalog(excludeId?: string, excludeUrl?: string): Promise<SurpriseResult> {
  // качество: только потоки 96 кбит/с и выше (станции без указанного битрейта отсекаются каталогом);
  // если такая случайная страница вдруг пуста — снимаем фильтр
  let found = await searchStations({ order: "random", limit: 50, bitrateMin: 96 }).catch(() => []);
  if (!found.length) found = await searchStations({ order: "random", limit: 50 });
  const exUrl = cleanUrl(excludeUrl);
  const rawPool = shuffle(
    found
      .map((f) => draftToStation(f))
      .filter((s) => s.id !== excludeId && (!exUrl || cleanUrl(s.url) !== exUrl))
  );
  if (!rawPool.length) throw new Error("Каталог не вернул станций");

  // На HTTPS-сайте ставим HTTPS-потоки в начало случайной очереди: голые HTTP Icecast-серверы
  // на портах :8000/:8080 чаще всего не имеют TLS и висят при подключении.
  const preferHttps = typeof location !== "undefined" && location.protocol === "https:";
  const pool = preferHttps
    ? [
        ...rawPool.filter((s) => /^https:\/\//i.test(s.url)),
        ...rawPool.filter((s) => !/^https:\/\//i.test(s.url)),
      ]
    : rawPool;

  const pick = pool[0];
  const queue = pool.map((s) => s.id);
  player.setEphemeral(pool);
  registerClick(pick.id);
  return { pick, queue };
}
