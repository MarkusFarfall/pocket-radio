#!/usr/bin/env node
/**
 * Ручной прогон /api/v1 с настоящим аккаунтом. Токены и пароли не печатаются.
 *
 *   POCKET_RADIO_BASE_URL=https://pocket-radio.markow39.online \
 *   POCKET_RADIO_LOGIN=... POCKET_RADIO_PASSWORD=... node scripts/api-smoke.mjs
 *
 * Вместо логина: POCKET_RADIO_ACCESS_TOKEN.
 * Проверка изоляции (необязательно): POCKET_RADIO_OTHER_LOGIN / POCKET_RADIO_OTHER_PASSWORD.
 * SMOKE_QUERY — запрос для поиска музыки (по умолчанию «jazz»).
 */
const env = process.env;
const BASE = (env.POCKET_RADIO_BASE_URL || "http://127.0.0.1:5173").replace(/\/+$/, "");
const API = `${BASE}/api/v1`;
let failed = 0;
let warned = 0;

const ok = (label, extra = "") => console.log(`  ✓ ${label} ${extra}`);
const warn = (label, extra = "") => (warned++, console.log(`  ! ${label} ${extra}`));
const fail = (label, extra = "") => (failed++, console.log(`  ✗ ${label} ${extra}`));
const check = (condition, label, extra = "") => (condition ? ok(label) : fail(label, extra));

async function call(path, { token, method = "GET", body } = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60_000),
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data, code: data?.error?.code, message: data?.error?.message };
}

/** Читает первые килобайты и ищет признаки MP3/AAC/M4A. */
async function audio(url) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15_000);
  try {
    const res = await fetch(url, { headers: { Range: "bytes=0-16383", "User-Agent": "valera-smoke" }, signal: ctl.signal });
    const reader = res.body.getReader();
    let bytes = Buffer.alloc(0);
    while (bytes.length < 8192) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes = Buffer.concat([bytes, value]);
    }
    await reader.cancel().catch(() => {});
    const type = res.headers.get("content-type") ?? "";
    let sync = bytes.subarray(0, 3).toString() === "ID3" || bytes.subarray(4, 8).toString() === "ftyp";
    for (let i = 0; !sync && i + 1 < bytes.length; i++) sync = bytes[i] === 0xff && (bytes[i + 1] & 0xe0) === 0xe0;
    const good = (res.status === 200 || res.status === 206) && sync && !/text\/|ogg|flac/i.test(type);
    return { good, info: `HTTP ${res.status} ${type}` };
  } catch (error) {
    return { good: false, info: error.cause?.code ?? error.name };
  } finally {
    clearTimeout(timer);
  }
}

async function checkAudio(label, item) {
  const direct = await audio(item.stream_url);
  if (direct.good) return ok(label, `(${item.format}, ${direct.info})`);
  const proxied = await audio(item.proxy_url);
  if (proxied.good) return warn(label, `напрямую: ${direct.info}; через proxy_url играет`);
  fail(label, `stream: ${direct.info}; proxy: ${proxied.info}`);
}

async function pool(items, size, run) {
  let next = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (next < items.length) await run(items[next++]);
  }));
}

async function login(loginName, password) {
  const res = await call("/auth/login", { method: "POST", body: { login: loginName, password } });
  if (res.status !== 200) throw new Error(`login: HTTP ${res.status} ${res.message ?? ""}`);
  return res.data;
}

async function main() {
  console.log(`API: ${API}`);
  const health = await call("/health");
  check(health.status === 200 && health.data?.ok, "GET /health", `HTTP ${health.status}`);
  check((await call("/stations")).status === 401, "без токена → 401");
  check((await call("/me", { token: "bad.token.value" })).status === 401, "мусорный токен → 401");

  let token = env.POCKET_RADIO_ACCESS_TOKEN;
  if (!token) {
    if (!env.POCKET_RADIO_LOGIN || !env.POCKET_RADIO_PASSWORD) throw new Error("Задайте POCKET_RADIO_LOGIN и POCKET_RADIO_PASSWORD");
    token = (await login(env.POCKET_RADIO_LOGIN, env.POCKET_RADIO_PASSWORD)).access_token;
    ok("POST /auth/login");
  }

  const me = await call("/me", { token });
  check(me.status === 200, "GET /me", me.message);
  console.log("    counts:", JSON.stringify(me.data?.counts));

  console.log("\nСтанции");
  const stations = (await call("/stations", { token })).data;
  check(stations?.total === me.data?.counts?.stations, `GET /stations: ${stations?.total} из ${me.data?.counts?.stations}`);
  await pool(stations?.items ?? [], 4, async (s) => {
    if (!s.playable) return warn(s.name, `playable:false (${s.format})`);
    await checkAudio(s.name, s);
  });

  let titled = false;
  for (const s of (stations?.items ?? []).filter((x) => x.playable).slice(0, 8)) {
    const now = await call(`/stations/${encodeURIComponent(s.id)}/now`, { token });
    if (now.data?.title) {
      ok(`now: ${s.name}`, `→ ${now.data.raw}`);
      titled = true;
      break;
    }
  }
  if (!titled) warn("now: ни одна из первых станций не отдала ICY-название");

  console.log("\nПлейлисты");
  const playlists = (await call("/playlists", { token })).data?.items ?? [];
  for (const p of playlists) {
    const full = (await call(`/playlists/${encodeURIComponent(p.id)}`, { token })).data;
    const items = full?.items ?? [];
    check(items.length === p.items_count && items.every((x, i) => x.index === i), `«${p.name}»: ${items.length}/${p.items_count} по порядку`);
    await pool(items, 4, async (x) => {
      if (!x.playable) return warn(`#${x.index} ${x.title}`, `playable:false (${x.format})`);
      await checkAudio(`#${x.index} ${x.title}`, x);
    });
  }

  console.log("\nКаталог");
  const query = env.SMOKE_QUERY || "jazz";
  const music = await call(`/music/search?q=${encodeURIComponent(query)}&limit=5`, { token });
  check(music.data?.items?.length > 0, `music/search «${query}»`, music.message);
  for (const t of music.data?.items ?? []) await checkAudio(t.title, t);
  const radio = await call("/radio/search?q=jazz&limit=3", { token });
  check(radio.data?.items?.length > 0, "radio/search", radio.message);

  console.log("\nSSRF и resolve");
  for (const url of ["http://localhost/a.mp3", "http://127.0.0.1:8000/", "http://10.0.0.1/s", "http://192.168.1.1/s", "http://169.254.169.254/latest/meta-data/", "http://[::1]/", "file:///etc/passwd"]) {
    const res = await call("/resolve", { token, method: "POST", body: { kind: "url", url } });
    check(res.status === 403 || res.status === 422, `${url} → ${res.status}`);
  }
  const first = stations?.items?.[0];
  if (first) {
    const res = await call("/resolve", { token, method: "POST", body: { kind: "station", id: first.id } });
    check(res.status === 200 && res.data?.title === first.name, "resolve station", res.message);
  }

  if (env.POCKET_RADIO_OTHER_LOGIN && env.POCKET_RADIO_OTHER_PASSWORD) {
    console.log("\nИзоляция аккаунтов");
    const other = (await login(env.POCKET_RADIO_OTHER_LOGIN, env.POCKET_RADIO_OTHER_PASSWORD)).access_token;
    if (first) check((await call(`/stations/${encodeURIComponent(first.sync_id)}`, { token: other })).status === 404, "чужая станция → 404");
    if (playlists[0]) check((await call(`/playlists/${encodeURIComponent(playlists[0].id)}`, { token: other })).status === 404, "чужой плейлист → 404");
  } else {
    warn("изоляция не проверялась (нет POCKET_RADIO_OTHER_LOGIN)");
  }

  console.log(`\nИтого: ошибок ${failed}, предупреждений ${warned}`);
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error(`Прогон прерван: ${error.message}`);
  process.exit(1);
});
