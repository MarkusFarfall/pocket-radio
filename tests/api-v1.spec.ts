import { expect, test } from "@playwright/test";
import { onRequest } from "../functions/api/v1/[[path]]";
import { handleApiRequest } from "../server/v1/router";
import type { Platform } from "../server/v1/types";

/** /api/v1 без сети: Supabase и Archive.org подменены через globalThis.fetch. */

const T = "2026-12-01T10:00:00+00:00";
const station = (id: string, url: string, extra: Record<string, unknown> = {}) => ({
  key: `station:${id}`,
  updated_at: T,
  deleted: false,
  data: { id, syncId: id, name: `Station ${id}`, url, kind: "http", genre: "Jazz", tags: [], favorite: false, createdAt: 1, updatedAt: 2, plays: 0, ...extra },
});
const item = (id: string, url: string, extra: Record<string, unknown> = {}) => ({ id, title: `Item ${id}`, url, kind: "vod", addedAt: 1, ...extra });

const DOCS = [
  station("a", "https://radio.example.com/live.mp3", { favorite: true, plays: 5, groupIds: ["f1"] }),
  station("b", "http://192.168.1.10:8000/live", { kind: "lan" }),
  station("c", "https://cdn.example.com/x/index.m3u8", { kind: "hls" }),
  { key: "station:gone", updated_at: T, deleted: true, data: null },
  {
    key: "playlist:p1",
    updated_at: T,
    deleted: false,
    data: {
      id: "p1",
      name: "Mix",
      updatedAt: 5,
      items: [
        item("1", "https://archive.org/download/rel/02.flac"),
        item("2", "https://pod.example.com/ep.mp3", { duration: 61 }),
        item("3", "local:x", { local: true }),
        item("4", "https://archive.org/download/rel/disc.bin#pocket-radio-cdda=1,0,10,little"),
      ],
    },
  },
  { key: "folders:registry", updated_at: T, deleted: false, data: { folders: [{ id: "f1", name: "Home", createdAt: 1 }], updatedAt: 1 } },
];

const METADATA = {
  metadata: { title: "Release", creator: "Band", year: "1999" },
  files: [
    { name: "02.flac", format: "Flac", source: "original", length: "100", size: "1000" },
    { name: "02.mp3", format: "VBR MP3", source: "derivative", original: "02.flac", size: "2000000", length: "1:40" },
    { name: "02.ogg", format: "Ogg Vorbis", source: "derivative", original: "02.flac" },
    { name: "disc.bin", format: "Unknown" },
  ],
};

const realFetch = globalThis.fetch;
let seen: string[] = [];

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test.beforeAll(() => {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const auth = new Headers(init?.headers).get("authorization");
    seen.push(url.href);
    if (url.hostname === "sb.test") {
      if (url.pathname === "/auth/v1/token") {
        const body = JSON.parse(String(init?.body)) as { password?: string; email?: string };
        if (body.password === "wrong") return reply({ msg: "Invalid login credentials" }, 400);
        return reply({ access_token: "tok-a", refresh_token: "ref", expires_in: 3600, user: { id: "a", email: body.email ?? "tester@login.pocketradio.app" } });
      }
      const who = auth === "Bearer tok-a" ? "a" : auth === "Bearer tok-b" ? "b" : null;
      if (!who) return reply({ message: "bad jwt" }, 401);
      if (url.pathname === "/auth/v1/user") return reply({ id: who, user_metadata: { login: `user-${who}` } });
      // Имитация RLS: чужие строки не видны.
      if (url.pathname === "/rest/v1/sync_docs") return reply(who === "a" && url.searchParams.get("offset") === "0" ? DOCS : []);
      return reply([]);
    }
    if (url.hostname === "archive.org" && url.pathname.startsWith("/metadata/")) return reply(METADATA);
    if (url.hostname === "archive.org" && url.pathname === "/advancedsearch.php") {
      return reply({ response: { numFound: 1, docs: [{ identifier: "rel", title: "Release", creator: "Band" }] } });
    }
    return reply({}, 500);
  }) as typeof fetch;
});
test.afterAll(() => {
  globalThis.fetch = realFetch;
});

const platform: Platform = {
  env: { SUPABASE_URL: "https://sb.test", SUPABASE_ANON_KEY: "anon-test-key" },
  safeFetch: async () => new Response(null, { status: 200, headers: { "content-type": "audio/mpeg" } }),
  assertPublicUrl: async (url) => {
    if (/^(localhost|127\.|10\.|192\.168\.|169\.254\.|\[)/.test(url.hostname)) throw new Error("forbidden_host");
  },
  nowPlaying: async () => ({ artist: "Artist", title: "Song" }),
};

let ip = 0;
async function api(path: string, init: RequestInit & { token?: string; env?: Record<string, string> } = {}) {
  const url = new URL(`https://app.test/api/v1${path}`);
  const headers = new Headers(init.headers);
  if (init.token) headers.set("authorization", `Bearer ${init.token}`);
  const res = await handleApiRequest(
    new Request(url, { ...init, headers }),
    { ...platform, env: { ...platform.env, ...init.env } },
    { base: url.origin, path: url.pathname.replace("/api/v1", ""), clientIp: `ip-${ip++}` },
  );
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
}
const post = (path: string, body: unknown, token?: string) => api(path, { method: "POST", body: JSON.stringify(body), token });

test("health и OPTIONS открыты, CORS только у публичного", async () => {
  const health = await api("/health");
  expect(health.body).toMatchObject({ ok: true, service: "pocket-radio-api" });
  expect((await api("/music/search", { method: "OPTIONS" })).headers.get("access-control-allow-origin")).toBe("*");
  expect((await api("/me", { method: "OPTIONS" })).headers.get("access-control-allow-origin")).toBeNull();
});

test("login / ошибки авторизации", async () => {
  const good = await post("/auth/login", { login: "tester", password: "right" });
  expect(good.body).toMatchObject({ access_token: "tok-a", token_type: "bearer", user: { id: "a", login: "tester" } });
  expect(good.headers.get("cache-control")).toBe("no-store");
  expect((await post("/auth/login", { login: "tester", password: "wrong" })).status).toBe(401);
  expect((await post("/auth/login", { login: "tester" })).status).toBe(400);
  for (const path of ["/me", "/library", "/stations", "/playlists", "/music/search?q=x", "/radio/search"]) {
    const res = await api(path);
    expect(res.status, path).toBe(401);
    expect(res.body.error.code).toBe("unauthorized");
  }
  expect((await api("/stations", { token: "expired" })).status).toBe(401);
});

test("service_role-ключ отклоняется", async () => {
  const res = await api("/me", { token: "tok-a", env: { SUPABASE_ANON_KEY: "sb_secret_x" } });
  expect(res.status).toBe(502);
  expect(res.body.error.code).toBe("not_configured");
});

test("станции: stream_url, LAN и HLS, фильтры, счётчики", async () => {
  const { body } = await api("/stations", { token: "tok-a" });
  expect(body.total).toBe(3);
  const [a, b, c] = body.items;
  expect(a).toMatchObject({ stream_url: "https://radio.example.com/live.mp3", playable: true, format: "mp3" });
  expect(a.proxy_url).toBe(`https://app.test/api/stream?u=${encodeURIComponent(a.url)}`);
  expect(b).toMatchObject({ stream_url: null, proxy_url: null, playable: false, format: "lan" });
  expect(c).toMatchObject({ playable: false, format: "hls", hls_url: c.url });
  expect((await api("/stations?folder=Home&favorite=true&sort=plays", { token: "tok-a" })).body.total).toBe(1);
  expect((await api("/me", { token: "tok-a" })).body.counts).toEqual({ stations: 3, playlists: 1, saved_tracks: 0, folders: 1 });
  expect((await api("/stations/a/now", { token: "tok-a" })).body).toMatchObject({ station_id: "a", raw: "Artist - Song" });
});

test("плейлист: порядок, FLAC → MP3-производный, локальные и CD-образы", async () => {
  const { body } = await api("/playlists/p1", { token: "tok-a" });
  expect(body.items.map((i: { index: number }) => i.index)).toEqual([0, 1, 2, 3]);
  expect(body.items[0]).toMatchObject({ stream_url: "https://archive.org/download/rel/02.mp3", playable: true, format: "mp3" });
  expect(body.items[1]).toMatchObject({ playable: true, duration_s: 61 });
  expect(body.items[2]).toMatchObject({ playable: false, format: "local", stream_url: null });
  expect(body.items[3]).toMatchObject({ playable: false, format: "cdda" });
  const queue = await post("/resolve", { kind: "playlist", id: "p1" }, "tok-a");
  expect(queue.body.queue).toHaveLength(4);
  expect(queue.body.stream_url).toBe("https://archive.org/download/rel/02.mp3");
});

test("чужой аккаунт ничего не видит", async () => {
  expect((await api("/stations", { token: "tok-b" })).body.total).toBe(0);
  expect((await api("/stations/a", { token: "tok-b" })).status).toBe(404);
  expect((await api("/playlists/p1", { token: "tok-b" })).status).toBe(404);
  expect((await post("/resolve", { kind: "station", id: "a" }, "tok-b")).status).toBe(404);
});

test("library?since фильтрует по updated_at и сообщает об удалениях", async () => {
  seen = [];
  const { body } = await api("/library?since=2026-11-01T00:00:00Z", { token: "tok-a" });
  expect(body.stations).toHaveLength(3);
  expect(body.deleted.stations).toEqual(["gone"]);
  expect(seen.some((u) => u.includes("updated_at=gt.2026-11-01"))).toBe(true);
  expect((await api("/library?since=вчера", { token: "tok-a" })).status).toBe(400);
});

test("поиск Archive.org и детали трека с alternatives", async () => {
  const search = await api("/music/search?q=band", { token: "tok-a" });
  expect(search.body.items[0]).toMatchObject({ id: "archive:rel:02.mp3", format: "mp3", playable: true, duration_s: 100, artist: "Band", year: "1999" });
  const track = await api(`/music/track/${encodeURIComponent("archive:rel:02.mp3")}`, { token: "tok-a" });
  expect(track.body.alternatives.map((a: { format: string }) => a.format)).toEqual(["ogg", "flac"]);
  const open = await api("/music/search?q=band", { env: { API_PUBLIC_CATALOG: "1" } });
  expect(open.status).toBe(200);
  expect(open.headers.get("cache-control")).toContain("s-maxage=300");
});

test("resolve отклоняет внутренние адреса", async () => {
  for (const url of ["http://localhost/", "http://127.0.0.1/a", "http://10.1.2.3/", "http://192.168.0.1/", "http://169.254.169.254/", "http://[::1]/"]) {
    const res = await post("/resolve", { kind: "url", url }, "tok-a");
    expect(res.status, url).toBe(403);
  }
  expect((await post("/resolve", { kind: "url", url: "file:///etc/passwd" }, "tok-a")).status).toBe(422);
  expect((await post("/resolve", { kind: "nope" }, "tok-a")).status).toBe(400);
});

test("обёртка Cloudflare Pages отдаёт те же ответы", async () => {
  const res = await onRequest({ request: new Request("https://app.test/api/v1/stations", { headers: { authorization: "Bearer tok-a" } }), env: platform.env });
  expect(res.status).toBe(200);
  expect(((await res.json()) as { total: number }).total).toBe(3);
});
