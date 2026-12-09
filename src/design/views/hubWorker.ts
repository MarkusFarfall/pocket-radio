/// <reference lib="webworker" />
/**
 * Парсинг слепка городов «Радио планеты» вне main-потока:
 * world-hubs.json (~1.5 МБ) + построение компактной сводки для витрины на Главной,
 * чтобы тяжёлый HubIndex не блокировал интерфейс при заходе.
 */
import { loadHubs } from "../../features/globe/data/hubs";

export interface HubWorkerPayload {
  stats: { cities: number; countries: number; stations: number } | null;
  top: Array<{ name: string; tz: string; count: number }>;
}

let started = false;

self.onmessage = (e: MessageEvent) => {
  if (e.data !== "load" || started) return;
  started = true;
  void loadHubs()
    .then((index) => {
      const hubs = [...index.hubs].sort((a, b) => b.count - a.count).slice(0, 14);
      const payload: HubWorkerPayload = {
        stats: {
          cities: index.hubs.length,
          countries: new Set(index.hubs.map((h) => h.cc)).size,
          stations: index.hubs.reduce((acc, h) => acc + h.count, 0),
        },
        top: hubs.map((h) => ({ name: h.name, tz: h.tz, count: h.count })),
      };
      self.postMessage(payload);
    })
    .catch(() => {
      self.postMessage({ stats: null, top: [] } satisfies HubWorkerPayload);
    });
};
