// Стресс-проверка устойчивости воспроизведения (аудит v34, часть «стабильность»).
// Условия: dev-сервер на 4175, управляемый поток на 4199 (stress/stream-server.mjs).
// Сценарии: зависание потока (stall), обрыв (drop), медленный поток (slow, 0.3×),
//           тормоза главного потока (long tasks), троттлинг CPU (CDP 4×),
//           потеря связи (эмбиент-фолбэк) и возврат связи.
import { chromium } from "@playwright/test";

const APP = process.env.APP_URL || "http://127.0.0.1:4175/";
const STREAM = process.env.STREAM_URL || "http://127.0.0.1:4199";
const CHROME = "/opt/playwright/browsers/chromium-1247/chrome-linux64/chrome";
const ONLY = process.argv[2] || ""; // фильтр по имени сценария

const ctl = (mode) => fetch(`${STREAM}/ctl?mode=${mode}`).then((r) => r.json());

async function newPage(browser, { tm = true, stationUrl = "http://127.0.0.1:4199/live.mp3", stationKind = "lan" } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 760 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));
  await page.addInitScript((tmOn) => {
    localStorage.setItem("pr.guest", "1");
    if (!tmOn) localStorage.setItem("radio.timeMachine", "0");
  }, tm);
  await page.goto(APP, { waitUntil: "load", timeout: 60_000 });
  await page.getByRole("button", { name: /Быстрый старт/ }).first().waitFor({ timeout: 40_000 });
  await page.evaluate(async ({ stationUrl, stationKind }) => {
    const w = window;
    const { player } = await import("/src/lib/player.ts");
    w.__p = player;
    const station = {
      id: "stress-live", name: "Stress Live", url: stationUrl, kind: stationKind,
      genre: "Test", mood: "", city: "", tags: [], icon: "", note: "", bitrate: 128,
    };
    w.__station = station;
    player.pin([station]);
    // сэмплер: статус/буфер/currentTime каждые 200 мс
    w.__tl = [];
    w.__sampling = true;
    const t0 = performance.now();
    const tick = () => {
      if (!w.__sampling) return;
      const p = w.__p;
      const s = p.getState();
      const d = p.getDelay();
      const a = p["audio"];
      w.__tl.push({
        t: Math.round(performance.now() - t0),
        st: s.status,
        ahead: d ? Math.round(d.ahead * 10) / 10 : null,
        err: s.error ? String(s.error).slice(0, 40) : null,
        fb: s.fallback ? s.fallback.kind : null,
        ct: Number.isFinite(a.currentTime) ? Math.round(a.currentTime * 100) / 100 : -1,
        paused: a.paused,
        rs: a.readyState,
      });
      setTimeout(tick, 200);
    };
    tick();
  }, { stationUrl, stationKind });
  return { ctx, page, errors };
}

const start = (page) => page.evaluate(async () => { const w = window; await w.__p.play(w.__station, [w.__station.id]); });
const snap = (page) => page.evaluate(() => { const s = window.__p.getState(); const d = window.__p.getDelay(); const a = window.__p["audio"]; return { st: s.status, ahead: d ? d.ahead : null, ct: a.currentTime, paused: a.paused, rs: a.readyState, err: s.error, fb: s.fallback?.kind ?? null }; });
const waitFor = async (page, cond, ms = 30000, step = 250) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const s = await snap(page);
    if (cond(s)) return { ok: true, ms: Date.now() - t0, s };
    await page.waitForTimeout(step);
  }
  return { ok: false, ms: Date.now() - t0, s: await snap(page) };
};

/** Ждём устойчивого восстановления: статус playing, буфер не пуст, currentTime растёт. */
const waitPlaying = async (page, ms = 45000) => {
  const t0 = Date.now();
  let last = null;
  while (Date.now() - t0 < ms) {
    const s = await snap(page);
    // в нативном пути (машина времени выкл.) задержки нет: ahead = null — это норма
    if (s.st === "playing" && (s.ahead === null || s.ahead > 0.5) && !s.paused) {
      if (last && s.ct > last.ct + 0.3) return { ok: true, ms: Date.now() - t0, s };
      last = s;
      await page.waitForTimeout(1200);
      continue;
    }
    last = null;
    await page.waitForTimeout(250);
  }
  return { ok: false, ms: Date.now() - t0, s: await snap(page) };
};

const summarize = (tl, from = 0) => {
  const out = [];
  let prev = null;
  for (const x of tl) {
    if (x.t < from) continue;
    const key = `${x.st}|${x.fb ?? ""}`;
    if (key !== prev) { out.push(`${(x.t / 1000).toFixed(1)}s:${x.st}${x.fb ? "(" + x.fb + ")" : ""}`); prev = key; }
  }
  return out.join(" → ");
};

const results = [];
const record = (name, ok, detail) => { results.push({ name, ok, detail }); console.log(`\n${ok ? "PASS" : "FAIL"}  ${name}\n      ${detail}`); };

const browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox", "--disable-dev-shm-usage", "--autoplay-policy=no-user-gesture-required", "--host-resolver-rules=MAP stress.test 127.0.0.1"] });

/* ------------------------------------------------------------------ */
/* 1. Короткое зависание потока (8 с) — буфер должен всё скрыть       */
if (!ONLY || ONLY === "stall-short") {
  await ctl("normal");
  const { ctx, page, errors } = await newPage(browser);
  await start(page);
  const up = await waitFor(page, (s) => s.st === "playing" && s.ahead > 3, 30000);
  const before = await snap(page);
  const tUp = await page.evaluate(() => Math.round(performance.now()));
  await ctl("stall");
  await page.waitForTimeout(4000);
  const during = await snap(page);
  await ctl("normal");
  await page.waitForTimeout(6000);
  const after = await snap(page);
  const tl = await page.evaluate(() => window.__tl);
  const statuses = summarize(tl);
  const firstPlaying = tl.findIndex((x) => x.st === "playing");
  const neverLeftPlaying = firstPlaying >= 0 && !tl.slice(firstPlaying).some((x) => x.st === "buffering" || x.st === "error" || x.st === "loading" || x.fb);
  record("stall-short (4 c зависания при буфере ~6 c)", up.ok && neverLeftPlaying,
    `до: ahead=${before.ahead?.toFixed(1)} ct=${before.ct.toFixed(1)} | во время: ${during.st} ahead=${during.ahead?.toFixed(1)} ct=${during.ct.toFixed(1)} | после: ${after.st} ahead=${after.ahead?.toFixed(1)} ct=${after.ct.toFixed(1)} | статусы: ${statuses} | errs ${errors.length}`);
  await ctx.close();
}

/* ------------------------------------------------------------------ */
/* 2. Долгое зависание (30 с) — исчерпание буфера и переподключение   */
if (!ONLY || ONLY === "stall-long") {
  await ctl("normal");
  const { ctx, page, errors } = await newPage(browser);
  await start(page);
  await waitFor(page, (s) => s.st === "playing" && s.ahead > 3, 30000);
  await ctl("stall");
  await page.waitForTimeout(30000);
  const mid = await snap(page);
  await ctl("normal");
  // ждём восстановления: играет и буфер растёт
  const rec = await waitPlaying(page, 45000);
  const tl = await page.evaluate(() => window.__tl);
  record("stall-long (30 c зависания → норма)", rec.ok,
    `после 30 с stall: ${mid.st}${mid.err ? " (" + mid.err + ")" : ""} ahead=${mid.ahead?.toFixed(1)} | восстановление: ${rec.ok ? "за " + (rec.ms / 1000).toFixed(1) + " с" : "НЕ восстановился"} (st=${rec.s.st} ahead=${rec.s.ahead?.toFixed(1)}) | статусы: ${summarize(tl)} | errs ${errors.length}`);
  await ctx.close();
}

/* ------------------------------------------------------------------ */
/* 3. Обрыв соединения (drop 6 с) — рвутся TCP-сокеты                 */
if (!ONLY || ONLY === "drop") {
  await ctl("normal");
  const { ctx, page, errors } = await newPage(browser);
  await start(page);
  await waitFor(page, (s) => s.st === "playing" && s.ahead > 3, 30000);
  await ctl("drop");
  await page.waitForTimeout(6000);
  const mid = await snap(page);
  await ctl("normal");
  const rec = await waitPlaying(page, 45000);
  const tl = await page.evaluate(() => window.__tl);
  record("drop (обрыв 6 c → норма)", rec.ok,
    `в обрыве: ${mid.st}${mid.err ? " (" + mid.err + ")" : ""} | восстановление: ${rec.ok ? "за " + (rec.ms / 1000).toFixed(1) + " с" : "НЕ восстановился (st=" + rec.s.st + " err=" + rec.s.err + ")"} | статусы: ${summarize(tl)} | errs ${errors.length}`);
  await ctx.close();
}

/* ------------------------------------------------------------------ */
/* 4. Медленный поток (0.3× реального времени, 20 с) — голодание      */
if (!ONLY || ONLY === "slow") {
  await ctl("normal");
  const { ctx, page, errors } = await newPage(browser);
  await start(page);
  await waitFor(page, (s) => s.st === "playing" && s.ahead > 3, 30000);
  await ctl("slow");
  await page.waitForTimeout(20000);
  const mid = await snap(page);
  await ctl("normal");
  const rec = await waitPlaying(page, 45000);
  const tl = await page.evaluate(() => window.__tl);
  const errorsSeen = tl.filter((x) => x.st === "error" || x.fb).length;
  record("slow (0.3× 20 c → норма)", rec.ok,
    `во время: ${mid.st} ahead=${mid.ahead?.toFixed(1)} ct=${mid.ct.toFixed(1)} paused=${mid.paused} | восстановление: ${rec.ok ? "за " + (rec.ms / 1000).toFixed(1) + " с" : "НЕ восстановился"} | ошибок/фолбэков в таймлайне: ${errorsSeen} | статусы: ${summarize(tl)} | errs ${errors.length}`);
  await ctx.close();
}

/* ------------------------------------------------------------------ */
/* 5. Тормоза главного потока (long tasks 600 мс каждые 800 мс, 12 с) */
if (!ONLY || ONLY === "jank") {
  await ctl("normal");
  const { ctx, page, errors } = await newPage(browser);
  await start(page);
  await waitFor(page, (s) => s.st === "playing" && s.ahead > 3, 30000);
  const t0 = await snap(page);
  await page.evaluate(() => {
    const w = window;
    w.__jank = true;
    const spin = () => {
      if (!w.__jank) return;
      const end = performance.now() + 600;
      while (performance.now() < end) {}
      setTimeout(spin, 200);
    };
    spin();
  });
  await page.waitForTimeout(12000);
  const during = await snap(page);
  await page.evaluate(() => { window.__jank = false; });
  const rec = await waitPlaying(page, 30000);
  const tl = await page.evaluate(() => window.__tl);
  const progressed = during.ct > t0.ct + 5; // звук шёл, несмотря на заморозку JS
  record("jank (заморозка JS 600/800 мс × 12 с)", progressed && rec.ok,
    `ct ${t0.ct.toFixed(1)} → ${during.ct.toFixed(1)} (шаг ${(during.ct - t0.ct).toFixed(1)} с) | во время: ${during.st} ahead=${during.ahead?.toFixed(1)} | после: ${rec.s.st} ahead=${rec.s.ahead?.toFixed(1)} | статусы: ${summarize(tl)} | errs ${errors.length}`);
  await ctx.close();
}

/* ------------------------------------------------------------------ */
/* 6. Троттлинг CPU ×4 (20 с)                                         */
if (!ONLY || ONLY === "cpu") {
  await ctl("normal");
  const { ctx, page, errors } = await newPage(browser);
  await start(page);
  await waitFor(page, (s) => s.st === "playing" && s.ahead > 3, 30000);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  const t0 = await snap(page);
  await page.waitForTimeout(20000);
  const during = await snap(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  const rec = await waitPlaying(page, 30000);
  const tl = await page.evaluate(() => window.__tl);
  record("cpu ×4 (20 с)", during.ct > t0.ct + 8 && rec.ok,
    `ct ${t0.ct.toFixed(1)} → ${during.ct.toFixed(1)} (шаг ${(during.ct - t0.ct).toFixed(1)} с) | во время: ${during.st} ahead=${during.ahead?.toFixed(1)} | после: ${rec.s.st} ahead=${rec.s.ahead?.toFixed(1)} | статусы: ${summarize(tl)} | errs ${errors.length}`);
  await ctx.close();
}

/* ------------------------------------------------------------------ */
/* 7. Потеря связи → эмбиент → возврат связи → эфир снова играет      */
if (!ONLY || ONLY === "net") {
  await ctl("normal");
  // LAN-станции needsInternet()=false (фолбэк на эмбиент для них не положен) — берём «интернетную»:
  // домен stress.test резолвится в 127.0.0.1 через --host-resolver-rules.
  const { ctx, page, errors } = await newPage(browser, { stationUrl: "http://stress.test:4199/live.mp3", stationKind: "http" });
  // connectivity: считаем «нет сети» — heartbeat и внешние пробы недоступны
  await page.route("**/connectivity.txt**", (r) => r.abort());
  await page.route("https://connectivitycheck.gstatic.com/**", (r) => r.abort());
  await page.route("https://cp.cloudflare.com/**", (r) => r.abort());
  await page.route("https://connectivity-check.ubuntu.com/**", (r) => r.abort());
  await start(page);
  await waitFor(page, (s) => s.st === "playing" && s.ahead > 3, 30000);
  await ctl("stall");
  // эмулируем обрыв сети для приложения: пробы падают + поток завис
  await page.evaluate(async () => { window.dispatchEvent(new Event("offline")); });
  const fb = await waitFor(page, (s) => !!s.fb, 40000);
  const fbSnap = await snap(page);
  // связь вернулась
  await page.unroute("**/connectivity.txt**");
  await ctl("normal");
  await page.evaluate(async () => { const { connectivity } = await import("/src/lib/connectivity.ts"); await connectivity.probe(); window.dispatchEvent(new Event("online")); });
  const back = await waitFor(page, (s) => s.st === "playing" && !s.fb && (s.ahead ?? 0) > 0.5, 45000);
  const tl = await page.evaluate(() => window.__tl);
  record("net (потеря связи → фолбэк → возврат)", fb.ok && back.ok,
    `фолбэк: ${fb.ok ? fbSnap.fb + " за " + (fb.ms / 1000).toFixed(1) + " с" : "НЕ наступил (st=" + fbSnap.st + ")"} | возврат к эфиру: ${back.ok ? "за " + (back.ms / 1000).toFixed(1) + " с" : "НЕ вернулся (st=" + back.s.st + " fb=" + back.s.fb + ")"} | статусы: ${summarize(tl)} | errs ${errors.length}`);
  await ctx.close();
}

/* ------------------------------------------------------------------ */
/* 8. Нативный путь (машина времени выкл.): обрыв и восстановление    */
if (!ONLY || ONLY === "native-drop") {
  await ctl("normal");
  const { ctx, page, errors } = await newPage(browser, { tm: false });
  await start(page);
  const up = await waitFor(page, (s) => s.st === "playing", 30000);
  const tmOff = await page.evaluate(() => !window.__p.getState().timeMachine);
  await ctl("drop");
  await page.waitForTimeout(6000);
  const mid = await snap(page);
  await ctl("normal");
  const rec = await waitPlaying(page, 60000);
  const tl = await page.evaluate(() => window.__tl);
  record("native-drop (TM выкл., обрыв 6 c)", up.ok && tmOff && rec.ok,
    `tm выкл: ${tmOff} | в обрыве: ${mid.st}${mid.err ? " (" + mid.err + ")" : ""} | восстановление: ${rec.ok ? "за " + (rec.ms / 1000).toFixed(1) + " с" : "НЕ восстановился (st=" + rec.s.st + " err=" + rec.s.err + ")"} | статусы: ${summarize(tl)} | errs ${errors.length}`);
  await ctx.close();
}

await ctl("normal");
await browser.close();
console.log("\n=== SUMMARY ===");
for (const r of results) console.log(`${r.ok ? "✔" : "✘"} ${r.name}`);
const failed = results.filter((r) => !r.ok).length;
console.log(`${results.length - failed}/${results.length} сценариев прошли`);
process.exit(failed ? 1 : 0);
