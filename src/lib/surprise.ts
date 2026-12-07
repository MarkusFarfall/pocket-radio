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

export async function surpriseFromCatalog(excludeId?: string, excludeUrl?: string): Promise<SurpriseResult> {
  // качество: только потоки 96 кбит/с и выше (станции без указанного битрейта отсекаются каталогом);
  // если такая случайная страница вдруг пуста — снимаем фильтр
  let found = await searchStations({ order: "random", limit: 40, bitrateMin: 96 }).catch(() => []);
  if (!found.length) found = await searchStations({ order: "random", limit: 40 });
  const exUrl = cleanUrl(excludeUrl);
  const pool = found
    .map((f) => draftToStation(f))
    .filter((s) => s.id !== excludeId && (!exUrl || cleanUrl(s.url) !== exUrl));
  if (!pool.length) throw new Error("Каталог не вернул станций");
  const pick = pool[Math.floor(Math.random() * pool.length)];
  const queue = [pick.id, ...pool.filter((s) => s.id !== pick.id).map((s) => s.id)];
  player.setEphemeral(pool);
  registerClick(pick.id);
  return { pick, queue };
}
