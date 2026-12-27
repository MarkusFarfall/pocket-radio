import { expect, test } from "@playwright/test";

test("the same bass hits trigger at 30 and 60 Hz, with no synthetic beats in silence", async ({ page }) => {
  await page.goto("/");
  const runs = await page.evaluate(async () => {
    const { AudioReactiveSampler } = await import("/src/lib/dynamicBg/audioSampler.ts");
    return [30, 60].map(hz => {
      let time = 0;
      const analyser = {
        frequencyBinCount: 1024,
        getFloatFrequencyData(buf: Float32Array) {
          buf.fill(-62);
          buf.fill(time % 0.5 < 0.08 ? -37.5 : -43, 1, 12);
          if (time >= 3) buf.fill(-Infinity);
        },
      };
      const sampler = new AudioReactiveSampler({
        getState: () => ({ status: "playing", station: { id: "drums" } }),
        getAudioAnalyser: () => ({ analyser, sampleRate: 48000 }),
      });
      const beats: number[] = [];
      let peak = 0;
      for (let i = 0; i < hz * 5; i++) {
        time = i / hz;
        const frame = sampler.sample(1 / hz, time, 1);
        if (frame.beat) beats.push(time);
        if (time >= 0.5 && time < 1) peak = Math.max(peak, frame.pulse);
      }
      return { beats, peak };
    });
  });
  for (const run of runs) expect(run.beats).toEqual([0.5, 1, 1.5, 2, 2.5]);
  expect(Math.abs(runs[0].peak - runs[1].peak)).toBeLessThan(0.08);
});

test("30 FPS preserves a transient between draws exactly once", async ({ page }) => {
  await page.goto("/");
  const events = await page.evaluate(async () => {
    const { AudioReactiveSampler } = await import("/src/lib/dynamicBg/audioSampler.ts");
    let index = 0;
    const analyser = {
      frequencyBinCount: 1024,
      getFloatFrequencyData(buf: Float32Array) {
        buf.fill(-62);
        buf.fill(index === 15 ? -30 : -49, 1, 12);
      },
    };
    const sampler = new AudioReactiveSampler({
      getState: () => ({ status: "playing", station: { id: "drums" } }),
      getAudioAnalyser: () => ({ analyser, sampleRate: 48000 }),
    });
    const hits: number[] = [];
    for (; index < 60; index++) {
      const frame = sampler.sample(1 / 60, index / 60, 1, index % 2 === 0 ? "draw" : "capture");
      if (frame.beat && frame.beatPower > 0.62) hits.push(index);
    }
    return hits;
  });
  expect(events).toEqual([16]);
});

test("30 and 60 FPS follow elapsed time on different displays without bursts after suspension", async () => {
  const { FramePacer } = await import("../src/lib/dynamicBg/framePacer");
  for (const hz of [30, 60, 90, 120, 144]) {
    for (const target of [30, 60]) {
      const pacer = new FramePacer();
      const draws: number[] = [];
      for (let i = 0; i < hz * 10; i++) {
        const now = i * 1000 / hz + 0.45 * Math.sin(i);
        if (pacer.ready(now, target)) draws.push(i);
      }
      expect(draws).toHaveLength(Math.min(hz, target) * 10);
      if (hz % target === 0) expect(draws.every((frame, i) => frame === i * hz / target)).toBe(true);
      expect(pacer.ready(30000, target)).toBe(true);
      expect(pacer.ready(30005, target)).toBe(false);
    }
  }
});

test("Web Audio finds the same off-grid kick drums at 30 and 60 FPS", async ({ page }) => {
  await page.goto("/");
  const results = await page.evaluate(async () => {
    const { AudioReactiveSampler } = await import("/src/lib/dynamicBg/audioSampler.ts");
    const hits = [0.313, 0.789, 1.265, 1.741];
    const sampleRate = 48000;
    const runs: number[][] = [];
    for (const hz of [30, 60]) {
      const ctx = new OfflineAudioContext(1, sampleRate * 2, sampleRate);
      const source = ctx.createBufferSource();
      source.buffer = ctx.createBuffer(1, sampleRate * 2, sampleRate);
      const data = source.buffer.getChannelData(0);
      let seed = 1;
      for (let i = 0; i < data.length; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const t = i / sampleRate;
        data[i] = (seed / 2 ** 32 - 0.5) * 0.012;
        for (const hit of hits) {
          const age = t - hit;
          if (age >= 0 && age < 0.16) data[i] += 0.65 * Math.exp(-age * 28) * Math.sin(2 * Math.PI * 80 * age);
        }
      }
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.22;
      source.connect(analyser).connect(ctx.destination);
      source.start();
      const sampler = new AudioReactiveSampler({
        getState: () => ({ status: "playing", station: { id: "drums" } }),
        getAudioAnalyser: () => ({ analyser, sampleRate }),
      });
      const beats: number[] = [];
      const checkpoints = Array.from({ length: 2 * hz - 1 }, (_, i) => ctx.suspend((i + 1) / hz));
      const rendering = ctx.startRendering();
      for (const checkpoint of checkpoints) {
        await checkpoint;
        if (sampler.sample(1 / hz, ctx.currentTime, 1).beat) beats.push(ctx.currentTime);
        await ctx.resume();
      }
      await rendering;
      runs.push(beats);
    }
    return { hits, runs };
  });
  for (const beats of results.runs) {
    expect(beats).toHaveLength(results.hits.length);
    beats.forEach((time, i) => {
      expect(time).toBeGreaterThanOrEqual(results.hits[i]);
      expect(time - results.hits[i]).toBeLessThan(0.055);
    });
  }
});

test("all four WebGL scenes draw animated frames at full detail with a 30 FPS clock", async ({ page }) => {
  await page.goto("/");
  const results = await page.evaluate(async () => {
    const { AudioReactiveSampler, SmoothPalette, createSceneEngine } = await import("/src/lib/dynamicBg/index.ts");
    const { DYNAMIC_BG_PALETTES } = await import("/src/design/theme.ts");
    const palette = new SmoothPalette(DYNAMIC_BG_PALETTES[0]);
    const input = {
      u: 0.5, v: 0.5, nx: 0, ny: 0, presence: 0, charge: 0, scrollOffset: 0, tiltX: 0, tiltY: 0,
      orbitDeltaX: 0, orbitDeltaY: 0, zoom: 1, ripples: [],
    };
    return Promise.all(["mesh", "aurora", "pulsar", "terrain", "vinyl"].map(async (scene) => {
      const canvas = document.createElement("canvas");
      const sampler = new AudioReactiveSampler();
      const engine = await createSceneEngine(scene as "mesh" | "aurora" | "pulsar" | "terrain" | "vinyl", canvas, "stage");
      const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
      if (!gl) return { scene, webgl: false };
      engine.setQuality?.(1, 3);
      engine.resize(192, 128, 1);
      const draw = (i: number) => {
        const audio = sampler.sample(1 / 30, i / 30, 1, "demo");
        engine.render(1 / 30, i / 30, audio, input, palette.update(1 / 30),
          { tier: 3, quality: 1, variant: "stage", pulsarShape: "sphere" });
        const pixels = new Uint8Array(canvas.width * canvas.height * 4);
        gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        return pixels;
      };
      const a = draw(0);
      const b = draw(1);
      const changed = a.some((value, i) => value !== b[i]);
      const error = gl.getError();
      engine.dispose();
      return { scene, changed, error };
    }));
  });
  for (const result of results) expect(result).toMatchObject({ changed: true, error: 0 });
});

test("auto FPS ignores isolated stalls and probes 60 again after sustained recovery", async () => {
  const { AutoFrameRate } = await import("../src/lib/dynamicBg/framePacer");
  const auto = new AutoFrameRate();
  for (const fps of [59, 31, 60, 42]) auto.observe(fps);
  expect(auto.target).toBe(60);
  auto.observe(44);
  expect(auto.target).toBe(30);
  for (let i = 0; i < 50; i++) auto.observe((i + 1) % 10 ? 30 : 24);
  expect(auto.target).toBe(30);
  for (let i = 0; i < 35; i++) auto.observe(30);
  expect(auto.target).toBe(60);
});
