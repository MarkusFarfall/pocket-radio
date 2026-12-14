import type { IncomingMessage, ServerResponse } from "node:http";

/**
 * Диагностика серверлесс-рантайма: говорит, какие именно импорты падают.
 * Времяемерка: убирается после починки Vercel-функций.
 */
export default async function handler(_req: IncomingMessage, res: ServerResponse): Promise<void> {
  const out: Record<string, string> = {};
  const probes: Array<[string, () => Promise<unknown>]> = [
    ["node:dns", () => import("node:dns")],
    ["node:stream/web", () => import("node:stream/web")],
    ["netGuard.js", () => import("../src/lib/netGuard.js")],
    ["_net.js", () => import("./_net.js")],
    ["_net.ts", () => import("./_net.ts")],
  ];
  for (const [key, load] of probes) {
    try {
      await load();
      out[key] = "ok";
    } catch (e) {
      out[key] = String(e instanceof Error ? `${e.message}` : e).slice(0, 300);
    }
  }
  res.statusCode = 200;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(out));
}
