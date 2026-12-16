import { expect, test } from "@playwright/test";

/**
 * «Машина времени» прямого эфира (delayBuffer): семантика края эфира.
 * Поток синтезируется локально и отдаётся в реальном времени (тихие MP3-кадры через
 * подменённый fetch) — без сети и без флейков.
 *
 * Инварианты (жалоба «чип всегда врёт»):
 *  - сразу после старта слушатель НА КРАЮ: atLiveEdge=true, detached=false, behind≈0
 *    (естественный запас буфера впереди — не повод показывать «В эфир»);
 *  - после seekBehindLive(N) — detached=true, behind≈N, atLiveEdge=false;
 *  - jumpToLive() возвращает на край: detached=false, atLiveEdge=true, окно истории сохранено;
 *  - seekBy(−N) от края — отмотка, seekBy(+N) обратно — снова край;
 *  - stop() гасит поток и больше не эмитит снапшоты.
 */
test.describe("time machine buffer", () => {
  test("edge semantics: live edge, rewind, jump back, stop", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => localStorage.setItem("pr.guest", "1"));
    await page.goto("/");

    const result = await page.evaluate(async () => {
      const { startDelayed } = await import("/src/lib/delayBuffer.ts");

      // Тихие MP3-кадры: MPEG1 Layer3, 128 kbps, 44.1 kHz, stereo (417 байт ≈ 0.0261 с).
      const FRAME = 417;
      const FRAME_SEC = 1152 / 44100;
      const FRAME_BYTES = (() => {
        const f = new Uint8Array(FRAME);
        f[0] = 0xff; f[1] = 0xfb; f[2] = 0x90; f[3] = 0x64;
        return f;
      })();
      const makeAudio = (sec: number) => {
        const frames = Math.max(1, Math.round(sec / FRAME_SEC));
        const out = new Uint8Array(frames * FRAME);
        for (let i = 0; i < frames; i++) out.set(FRAME_BYTES, i * FRAME);
        return out;
      };

      // Поток "в эфире": первый всплеск 2.5 с, затем ~0.26 с аудио каждые 260 мс (1:1 реальному времени).
      const STREAM_URL = "https://time-machine.test/live.mp3";
      const origFetch = window.fetch.bind(window);
      let streamTimer = 0;
      window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input) !== STREAM_URL) return origFetch(input, init);
        let closed = false;
        const stopTimer = () => {
          if (streamTimer) { clearInterval(streamTimer); streamTimer = 0; }
        };
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(makeAudio(2.5));
            streamTimer = window.setInterval(() => {
              if (closed) return;
              try {
                controller.enqueue(makeAudio(0.261));
              } catch {
                closed = true;
                stopTimer();
              }
            }, 260);
          },
          cancel() {
            closed = true;
            stopTimer();
          },
        });
        return new Response(body, { status: 200, headers: { "Content-Type": "audio/mpeg" } });
      };

      const el = new Audio();
      el.muted = true; // разрешает play() без жеста пользователя
      let progressCount = 0;
      const setup = await startDelayed(el, [STREAM_URL], { onProgress: () => { progressCount++; } });
      if (!setup.ok) {
        stopTimer();
        return { ok: false as const, reason: setup.reason };
      }

      const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
      const snap = () => setup.handle.getSnapshot();
      const waitFor = async (cond: (s: ReturnType<typeof snap>) => boolean, ms = 20000) => {
        const t0 = performance.now();
        while (performance.now() - t0 < ms) {
          if (cond(snap())) return true;
          await wait(150);
        }
        return false;
      };

      void el.play().catch(() => undefined);
      // Ждём, пока накопится ≥ 14 с истории (калибровка запаса при этом уже прошла).
      const started = await waitFor((s) => s.windowSec > 14 && !el.paused);
      await wait(1200);
      const edge = snap(); // на краю: НЕ отмотка, несмотря на запас впереди

      const rewound = setup.handle.seekBehindLive(8);
      await wait(300);
      const afterBack = snap();

      const jumped = setup.handle.jumpToLive();
      await wait(300);
      const afterLive = snap();

      setup.handle.seekBy(-4);
      await wait(300);
      const after4Back = snap();
      setup.handle.seekBy(4);
      await wait(300);
      const after4Fwd = snap();

      // stop(): поток отпущен, снапшоты прекращены.
      setup.handle.stop();
      const countAtStop = progressCount;
      await wait(1400);
      const emittedAfterStop = progressCount - countAtStop;

      return {
        ok: true as const,
        started,
        edge: { live: edge.atLiveEdge, det: edge.detached, behind: edge.behind, ahead: edge.ahead, rew: edge.rewindable, win: edge.windowSec },
        rewound,
        afterBack: { live: afterBack.atLiveEdge, det: afterBack.detached, behind: afterBack.behind },
        jumped,
        afterLive: { live: afterLive.atLiveEdge, det: afterLive.detached, behind: afterLive.behind, win: afterLive.windowSec },
        after4Back: { live: after4Back.atLiveEdge, det: after4Back.detached, behind: after4Back.behind },
        after4Fwd: { live: after4Fwd.atLiveEdge, det: after4Fwd.detached, behind: after4Fwd.behind },
        emittedAfterStop,
        srcAfterStop: el.getAttribute("src") ?? "",
      };
    });

    if (!result.ok) {
      throw new Error(`startDelayed не поднялся: ${result.reason}`);
    }
    expect(result.started).toBe(true);

    // Край эфира: слушатель ничего не отматывал — «В эфир» показывать нечего.
    expect(result.edge.live).toBe(true);
    expect(result.edge.det).toBe(false);
    expect(result.edge.behind).toBeLessThan(1.5);
    expect(result.edge.win).toBeGreaterThan(15);

    // Ручная отмотка на −8 с.
    expect(result.rewound).toBe(true);
    expect(result.afterBack.det).toBe(true);
    expect(result.afterBack.live).toBe(false);
    expect(result.afterBack.behind).toBeGreaterThan(5.5);
    expect(result.afterBack.behind).toBeLessThan(10.5);

    // «В эфир» возвращает на край, история остаётся.
    expect(result.jumped).toBe(true);
    expect(result.afterLive.live).toBe(true);
    expect(result.afterLive.det).toBe(false);
    expect(result.afterLive.behind).toBeLessThan(1.5);
    expect(result.afterLive.win).toBeGreaterThan(15);

    // ±4 с: назад — отмотка, вперёд до края — снова эфир.
    expect(result.after4Back.det).toBe(true);
    expect(result.after4Back.behind).toBeGreaterThan(1.5);
    expect(result.after4Fwd.live).toBe(true);
    expect(result.after4Fwd.det).toBe(false);
    expect(result.after4Fwd.behind).toBeLessThan(1.5);

    // После stop() поток отпущен и снапшоты прекращены.
    expect(result.emittedAfterStop).toBe(0);
    expect(result.srcAfterStop).toBe("");
    expect(errors).toEqual([]);
  });
});
