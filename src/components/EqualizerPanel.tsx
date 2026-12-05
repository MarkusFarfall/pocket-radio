import { useEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent } from "react";
import { Check, RotateCcw, Save, SlidersHorizontal, Trash2, Waves } from "lucide-react";
import { Modal, Toggle, btnGhost, inputCls } from "./ui";
import { player, usePlayer } from "../lib/player";
import { EQUALIZER_BANDS, EQUALIZER_PRESETS, equalizerPresetName } from "../lib/equalizer";
import { cn } from "../utils/cn";
import { toast } from "../lib/toast";

function buildSmoothCurvePath(pts: { x: number; y: number }[]): string {
  if (!pts.length) return "";
  if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;
  let d = `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  return d;
}

function PresetSparkline({ gains }: { gains: number[] }) {
  const pts = gains.map((g, i) => ({
    x: 1.5 + (i / (gains.length - 1)) * 19,
    y: 6 - (g / 12) * 4.5,
  }));
  return (
    <svg viewBox="0 0 22 12" className="h-3 w-5.5 shrink-0 overflow-visible opacity-80" aria-hidden="true">
      <path d={buildSmoothCurvePath(pts)} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function clientToSvgPoint(svg: SVGSVGElement, clientX: number, clientY: number): { x: number; y: number } | null {
  const ctm = svg.getScreenCTM();
  if (ctm) {
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const mapped = pt.matrixTransform(ctm.inverse());
    return { x: mapped.x, y: mapped.y };
  }
  const r = svg.getBoundingClientRect();
  if (!r.width || !r.height) return null;
  return {
    x: ((clientX - r.left) / r.width) * 560,
    y: ((clientY - r.top) / r.height) * 144,
  };
}

function AcousticCurveStage({
  gainsDb,
  enabled,
  bypassed,
  playing,
  activeBand,
  onHoverBand,
  onScrubBand,
}: {
  gainsDb: number[];
  enabled: boolean;
  bypassed: boolean;
  playing: boolean;
  activeBand: number | null;
  onHoverBand: (idx: number | null) => void;
  onScrubBand: (idx: number, gain: number) => void;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const draggingRef = useRef(false);
  const lockedBandRef = useRef<number | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!enabled || bypassed) return;
    const reduced =
      document.documentElement.dataset.motion === "reduced" ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) return;
    const id = window.setInterval(() => setTick((t) => (t + 1) % 360), playing ? 70 : 140);
    return () => window.clearInterval(id);
  }, [enabled, bypassed, playing]);

  const X_MIN = 28;
  const X_SPAN = 504; // 28 .. 532 inside 560 viewBox
  const Y_ZERO = 72;
  const Y_PER_DB = 4.2; // ±12 dB -> 21.6 .. 122.4

  const coords = useMemo(
    () =>
      gainsDb.map((gain, i) => ({
        x: X_MIN + i * (X_SPAN / (gainsDb.length - 1)),
        y: Y_ZERO - gain * Y_PER_DB,
      })),
    [gainsDb]
  );

  const linePath = useMemo(() => buildSmoothCurvePath(coords), [coords]);
  const areaPath = useMemo(() => `${linePath} L ${X_MIN + X_SPAN} ${Y_ZERO} L ${X_MIN} ${Y_ZERO} Z`, [linePath]);

  const bandFromSvgX = (vx: number) =>
    Math.max(0, Math.min(9, Math.round(((vx - X_MIN) / X_SPAN) * 9)));

  const gainFromSvgY = (vy: number) => {
    const rawDb = (Y_ZERO - vy) / Y_PER_DB;
    return Math.max(-12, Math.min(12, Math.round(rawDb * 2) / 2));
  };

  const applyPointer = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return;
    const pt = clientToSvgPoint(svg, clientX, clientY);
    if (!pt) return;
    const idx = lockedBandRef.current !== null ? lockedBandRef.current : bandFromSvgX(pt.x);
    const snapped = gainFromSvgY(pt.y);
    onHoverBand(idx);
    onScrubBand(idx, snapped);
  };

  const activeInfo = activeBand !== null ? EQUALIZER_BANDS[activeBand] : null;
  const activeGain = activeBand !== null ? gainsDb[activeBand] ?? 0 : 0;

  return (
    <div className="relative px-3 pt-3 pb-1.5 sm:px-4">
      <div className="mb-1.5 flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.14em] text-muted">
        <span className="inline-flex items-center gap-1.5">
          <Waves size={12} className={cn(enabled && !bypassed ? "text-accent" : "text-muted")} />
          {enabled ? (bypassed ? "BYPASS · A/B ОРИГИНАЛ" : "АЧХ · 10 ПОЛОС") : "АЧХ · В ОЖИДАНИИ"}
        </span>
        {activeInfo ? (
          <span className="font-bold text-accent">
            {activeInfo.label} Гц · {activeGain > 0 ? "+" : ""}
            {activeGain.toFixed(activeGain % 1 === 0 ? 0 : 1)} дБ
          </span>
        ) : (
          <span>±12 дБ</span>
        )}
      </div>

      <svg
        ref={svgRef}
        viewBox="0 0 560 144"
        className="block aspect-[560/144] h-auto w-full touch-none select-none overflow-visible cursor-crosshair"
        role="img"
        aria-label="Кривая настроенного эквалайзера"
        onPointerDown={(e) => {
          const svg = svgRef.current;
          if (!svg) return;
          const pt = clientToSvgPoint(svg, e.clientX, e.clientY);
          if (pt) {
            // Если клик попал в радиус 18px от конкретного узла — фиксируем именно эту полосу на время перетаскивания
            let nearIdx: number | null = null;
            let bestDist = 18;
            coords.forEach((c, idx) => {
              const dist = Math.hypot(pt.x - c.x, pt.y - c.y);
              if (dist <= bestDist) {
                bestDist = dist;
                nearIdx = idx;
              }
            });
            lockedBandRef.current = nearIdx;
          } else {
            lockedBandRef.current = null;
          }
          draggingRef.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          applyPointer(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (draggingRef.current) {
            applyPointer(e.clientX, e.clientY);
          } else {
            const svg = svgRef.current;
            if (!svg) return;
            const pt = clientToSvgPoint(svg, e.clientX, e.clientY);
            if (!pt) return;
            onHoverBand(bandFromSvgX(pt.x));
          }
        }}
        onPointerUp={() => {
          draggingRef.current = false;
          lockedBandRef.current = null;
        }}
        onPointerCancel={() => {
          draggingRef.current = false;
          lockedBandRef.current = null;
        }}
        onPointerLeave={() => {
          if (!draggingRef.current) {
            lockedBandRef.current = null;
            onHoverBand(null);
          }
        }}
      >
        {/* dB horizontal reference lines (+12, +6, 0, -6, -12) */}
        {[21.6, 46.8, 72, 97.2, 122.4].map((y, idx) => (
          <g key={y}>
            <line
              x1={X_MIN}
              x2={X_MIN + X_SPAN}
              y1={y}
              y2={y}
              stroke="currentColor"
              strokeOpacity={idx === 2 ? 0.28 : 0.08}
              strokeDasharray={idx === 2 ? undefined : "2 5"}
            />
          </g>
        ))}

        {/* Subtle kinetic harmonic bars breathing behind the spline */}
        {Array.from({ length: 36 }, (_, i) => {
          const x = X_MIN + i * (X_SPAN / 35);
          const bandFloat = (i / 35) * 9;
          const b0 = Math.floor(bandFloat);
          const b1 = Math.min(9, b0 + 1);
          const t = bandFloat - b0;
          const interpGain = (gainsDb[b0] ?? 0) * (1 - t) + (gainsDb[b1] ?? 0) * t;
          const wave = enabled && !bypassed
            ? (Math.sin(tick * 0.16 + i * 0.6) * 0.5 + 0.5) * (playing ? 15 : 6)
            : 2;
          const h = Math.max(3, wave + Math.max(0, interpGain) * 1.6);
          return (
            <rect
              key={i}
              x={x - 1.5}
              y={123 - h}
              width="3"
              height={h}
              rx="1.5"
              fill="var(--accent)"
              fillOpacity={enabled && !bypassed ? 0.15 : 0.05}
            />
          );
        })}

        {/* Smooth cubic Bezier response area & spline */}
        <path d={areaPath} fill="var(--accent)" fillOpacity={enabled && !bypassed ? 0.1 : 0.05} />
        <path
          d={linePath}
          fill="none"
          stroke={enabled && !bypassed ? "var(--accent)" : "currentColor"}
          strokeOpacity={enabled && !bypassed ? 1 : 0.4}
          strokeWidth="2.6"
          strokeLinecap="round"
        />

        {/* Interactive nodes with exact cursor hit rings and double-click reset */}
        {coords.map((pt, idx) => {
          const hot = activeBand === idx;
          return (
            <g key={idx}>
              {hot && (
                <line
                  x1={pt.x}
                  x2={pt.x}
                  y1={18}
                  y2={124}
                  stroke="var(--accent)"
                  strokeOpacity="0.3"
                  strokeDasharray="2 3"
                />
              )}
              {hot && (
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r={11}
                  fill="var(--accent)"
                  fillOpacity="0.14"
                />
              )}
              <circle
                cx={pt.x}
                cy={pt.y}
                r={hot ? 5.8 : 4.2}
                fill={enabled && !bypassed ? "var(--accent)" : "var(--muted)"}
                stroke="var(--surface)"
                strokeWidth="2"
              />
              <circle
                cx={pt.x}
                cy={pt.y}
                r={15}
                fill="transparent"
                className="cursor-grab active:cursor-grabbing"
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  onScrubBand(idx, 0);
                }}
              />
            </g>
          );
        })}

        {EQUALIZER_BANDS.map((band, idx) => (
          <text
            key={band.hz}
            x={coords[idx].x}
            y="138"
            fill={activeBand === idx ? "var(--accent)" : "currentColor"}
            fillOpacity={activeBand === idx ? 0.95 : 0.45}
            fontSize="9"
            fontWeight={activeBand === idx ? "700" : "500"}
            textAnchor="middle"
            fontFamily="var(--font-mono)"
          >
            {band.label}
          </text>
        ))}
      </svg>
    </div>
  );
}

function VerticalBandFader({
  band,
  gain,
  enabled,
  highlighted,
  onHover,
  onChange,
}: {
  band: (typeof EQUALIZER_BANDS)[number];
  gain: number;
  enabled: boolean;
  highlighted: boolean;
  onHover: (active: boolean) => void;
  onChange: (nextGain: number) => void;
}) {
  const grooveRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  // norm: 0 at +12dB (top), 1 at -12dB (bottom)
  const capPct = ((12 - gain) / 24) * 100;
  const fillTopPct = gain >= 0 ? capPct : 50;
  const fillHeightPct = Math.abs(gain / 24) * 100;

  const updateFromClientY = (clientY: number) => {
    const el = grooveRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (!r.height) return;
    const ratio = Math.max(0, Math.min(1, (clientY - r.top) / r.height));
    const rawDb = 12 - ratio * 24;
    const snapped = Math.round(rawDb * 2) / 2;
    onChange(snapped);
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    setDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
    inputRef.current?.focus({ preventScroll: true });
    updateFromClientY(e.clientY);
  };

  return (
    <div
      onPointerEnter={() => onHover(true)}
      onPointerLeave={() => onHover(false)}
      className={cn("eq-fader-col", highlighted && "!border-accent/55")}
    >
      <output
        className={cn(
          "font-mono text-[10px] font-bold tabular-nums leading-none",
          gain !== 0 && enabled ? "text-accent" : "text-muted"
        )}
      >
        {gain > 0 ? `+${gain.toFixed(gain % 1 === 0 ? 0 : 1)}` : gain.toFixed(gain % 1 === 0 ? 0 : 1)}
      </output>

      <div
        className="eq-fader-track my-1"
        onPointerDown={handlePointerDown}
        onPointerMove={(e) => {
          if (dragging) updateFromClientY(e.clientY);
        }}
        onPointerUp={() => setDragging(false)}
        onPointerCancel={() => setDragging(false)}
        onDoubleClick={() => onChange(0)}
        title="Двойной клик — сброс в 0 дБ"
      >
        <div ref={grooveRef} className="eq-fader-groove">
          <div className="eq-fader-zero" />
          <div
            className="eq-fader-fill"
            style={{
              top: `${fillTopPct}%`,
              height: `${fillHeightPct}%`,
              opacity: enabled ? 0.95 : 0.35,
              transition: dragging ? "none" : undefined,
            }}
          />
          <div
            className="eq-fader-cap"
            style={{
              top: `${capPct}%`,
              transition: dragging ? "none" : undefined,
            }}
          />
        </div>

        <input
          ref={inputRef}
          type="range"
          min={-12}
          max={12}
          step={0.5}
          value={gain}
          aria-label={`Полоса ${band.hz} Гц`}
          aria-valuetext={`${band.hz} герц, ${gain > 0 ? "плюс " : gain < 0 ? "минус " : ""}${Math.abs(gain)} децибел`}
          onChange={(event) => onChange(Number(event.target.value))}
          className="eq-fader-native pointer-events-none"
        />
      </div>

      <span className="font-mono text-[10px] font-semibold tracking-tight text-muted">
        {band.label}
      </span>
    </div>
  );
}

export function EqualizerPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const p = usePlayer();
  const eq = p.equalizer;
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState("");
  const [activeBand, setActiveBand] = useState<number | null>(null);

  useEffect(() => {
    if (!open) {
      setSaving(false);
      setName("");
      setActiveBand(null);
    }
  }, [open]);

  const saveProfile = (event: FormEvent) => {
    event.preventDefault();
    if (!player.saveEqualizerPreset(name)) return;
    toast(`Профиль «${name.trim()}» сохранён`, "ok");
    setName("");
    setSaving(false);
  };

  const comparison = p.equalizerComparison;
  const comparisonReady = !eq.matchLevel || comparison.ready || comparison.locked;
  const supportMessage = !eq.enabled
    ? "Эквалайзер выключен. Звук воспроизводится без коррекции тембра."
    : p.equalizerBypass
      ? eq.matchLevel
        ? "Слушаете оригинал с согласованным уровнем A/B. Коррекция тембра отключена."
        : "Слушаете оригинал без EQ. Выравнивание уровня отключено."
      : p.equalizerAvailability === "unavailable"
        ? "Этот поток не разрешает обработку звука или обработчик недоступен. Он продолжает играть как обычно; эквалайзер попробует включиться на следующем источнике."
        : p.equalizerAvailability === "unsupported"
          ? "В этом браузере недоступна безопасная обработка EQ (Web Audio / AudioWorklet). Воспроизведение останется без изменений."
          : p.equalizerAvailability === "checking"
            ? "Проверяем, разрешает ли источник обработку звука…"
            : p.equalizerAvailability === "available"
              ? "Эквалайзер применяется к текущему источнику. Кривая обновляется без перезапуска трека."
              : p.equalizer.enabled && p.equalizerAvailability === "idle"
                ? "Профиль сохранён и применится к следующему совместимому источнику."
                : "Для потоков без поддержки обработки звук продолжит играть без изменений.";

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      mobile="page"
      title={
        <span className="flex items-center gap-2.5">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent/12 text-accent">
            <SlidersHorizontal size={16} />
          </span>
          <span>Эквалайзер</span>
        </span>
      }
    >
      <div className="eq-studio-root space-y-4 p-4 sm:p-6">
        {/* Верхний блок питания и статуса */}
        <section className="flex items-center justify-between gap-4 rounded-2xl border border-line bg-surface-2/45 px-4 py-3.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className={cn("eq-live-led", eq.enabled && !p.equalizerBypass && "eq-live-led--on")} />
              <span className="text-sm font-semibold text-ink">Обработка тембра</span>
              <span className="rounded-md border border-line bg-surface px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-muted">
                {equalizerPresetName(eq)}
              </span>
            </div>
            <p
              role="status"
              aria-live="polite"
              className="mt-1 text-xs leading-relaxed text-muted"
            >
              {supportMessage}
            </p>
          </div>
          <Toggle
            checked={eq.enabled}
            onChange={(enabled) => player.updateEqualizer({ ...eq, enabled })}
            label="Включить эквалайзер"
          />
        </section>

        {/* Сплайн-экран АЧХ + A/B контроль */}
        <section className="eq-scope-stage">
          <AcousticCurveStage
            gainsDb={eq.gainsDb}
            enabled={eq.enabled}
            bypassed={p.equalizerBypass}
            playing={p.status === "playing"}
            activeBand={activeBand}
            onHoverBand={setActiveBand}
            onScrubBand={(idx, gain) => player.setEqualizerBand(idx, gain)}
          />

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/70 px-3.5 py-2.5 sm:px-5">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => player.setEqualizerBypass(!p.equalizerBypass)}
                disabled={!eq.enabled || p.equalizerAvailability !== "available" || (!p.equalizerBypass && !comparisonReady)}
                aria-pressed={p.equalizerBypass}
                className={cn(
                  "min-h-9 rounded-xl border px-3 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-45",
                  p.equalizerBypass
                    ? "border-accent bg-accent text-accent-ink"
                    : "border-line bg-surface text-ink hover:border-ink/30"
                )}
              >
                {p.equalizerBypass ? "Вернуть EQ" : "Сравнить без EQ"}
              </button>
              {comparison.locked && (
                <button
                  type="button"
                  onClick={() => player.endEqualizerComparison()}
                  className="min-h-9 rounded-lg px-2.5 text-xs font-semibold text-muted transition hover:bg-surface hover:text-ink"
                >
                  Завершить A/B
                </button>
              )}
            </div>

            <div className="flex items-center gap-2.5">
              <span className="text-xs font-medium text-muted">Выравнивание A/B</span>
              <Toggle
                checked={eq.matchLevel}
                onChange={(matchLevel) => player.updateEqualizer({ ...eq, matchLevel })}
                label="Согласовать уровень A/B"
              />
            </div>
          </div>

          <p
            className="border-t border-line/50 px-3.5 py-2 text-[11px] leading-relaxed text-muted sm:px-5"
            data-testid="eq-comparison-status"
            aria-live="polite"
          >
            {!eq.matchLevel
              ? "Сравнение без выравнивания: исходный звук может быть заметно громче."
              : comparison.locked
                ? `Поправка зафиксирована: оригинал ${comparison.dryDb.toFixed(1)} дБ · EQ ${comparison.wetDb.toFixed(1)} дБ.`
                : eq.enabled && p.equalizerAvailability === "available" && !comparison.ready
                  ? "Для честного A/B измеряем секунду звучащего сигнала после правки."
                  : "Сравнение ослабляет более громкую ветку по измеренному RMS без автогромкости."}
          </p>
        </section>

        {/* Профили со спарклайнами кривых */}
        <section aria-label="Готовые профили">
          <div className="mb-2 flex items-center justify-between gap-3">
            <h3 className="font-mono text-[11px] font-bold uppercase tracking-[0.12em] text-muted">Профили звучания</h3>
            <button
              type="button"
              onClick={() => player.selectEqualizerPreset("flat")}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-muted transition hover:bg-surface-2 hover:text-ink"
              aria-label="Сбросить эквалайзер"
            >
              <RotateCcw size={12} /> Сброс в 0 дБ
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {EQUALIZER_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => player.selectEqualizerPreset(preset.id)}
                aria-pressed={eq.presetId === preset.id}
                title={preset.description}
                className="eq-preset-chip shrink-0"
              >
                <PresetSparkline gains={preset.gainsDb} />
                <span>{preset.name}</span>
              </button>
            ))}

            {eq.savedPresets.map((preset) => (
              <div
                key={preset.id}
                className={cn(
                  "flex shrink-0 overflow-hidden rounded-xl border bg-surface transition",
                  eq.presetId === preset.id ? "border-accent/60" : "border-line"
                )}
              >
                <button
                  type="button"
                  onClick={() => player.selectEqualizerPreset(preset.id)}
                  aria-pressed={eq.presetId === preset.id}
                  className={cn(
                    "inline-flex min-h-10 max-w-40 items-center gap-2 truncate px-3 text-xs font-semibold transition",
                    eq.presetId === preset.id ? "bg-accent/10 text-ink" : "text-muted hover:text-ink"
                  )}
                >
                  <PresetSparkline gains={preset.gainsDb} />
                  <span className="truncate">{preset.name}</span>
                </button>
                <button
                  type="button"
                  onClick={() => player.deleteEqualizerPreset(preset.id)}
                  className="flex min-h-10 w-9 items-center justify-center border-l border-line text-muted transition hover:bg-bad/10 hover:text-bad"
                  aria-label={`Удалить профиль ${preset.name}`}
                  title="Удалить профиль"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
          </div>
        </section>

        {/* 10 вертикальных студийных фейдеров */}
        <section aria-label="Полосы эквалайзера">
          <div className="mb-2 flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.12em] text-muted">
            <span>Частотные полосы (Гц)</span>
            <span>Тяните фейдер или рисуйте по кривой</span>
          </div>
          <div className="eq-fader-rack">
            {EQUALIZER_BANDS.map((band, index) => (
              <VerticalBandFader
                key={band.hz}
                band={band}
                gain={eq.gainsDb[index] ?? 0}
                enabled={eq.enabled}
                highlighted={activeBand === index}
                onHover={(on) => setActiveBand(on ? index : null)}
                onChange={(val) => player.setEqualizerBand(index, val)}
              />
            ))}
          </div>
        </section>

        {/* Тонкая калибровка (Предусиление и Headroom) */}
        <details className="group rounded-2xl border border-line bg-surface-2/35">
          <summary className="cursor-pointer list-none px-4 py-2.5 text-xs font-semibold text-muted transition hover:text-ink marker:hidden">
            Калибровка усиления и защита от клиппинга
          </summary>
          <div className="space-y-3 border-t border-line px-4 py-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-ink">Автоматический запас (Headroom)</div>
                <p className="mt-0.5 text-xs leading-relaxed text-muted">
                  Компенсирует подъём частот и бережёт динамику без искажений на пиках.
                </p>
              </div>
              <Toggle
                checked={eq.autoHeadroom}
                onChange={(autoHeadroom) => player.updateEqualizer({ ...eq, autoHeadroom, presetId: "custom" })}
                label="Автоматический запас от перегруза"
              />
            </div>
            <label className="block">
              <span className="flex items-center justify-between font-mono text-xs font-semibold text-muted">
                <span>Предусиление (Preamp)</span>
                <output className="text-ink">
                  {eq.preampDb > 0 ? "+" : ""}
                  {eq.preampDb.toFixed(eq.preampDb % 1 === 0 ? 0 : 1)} дБ
                </output>
              </span>
              <input
                className="slider mt-2"
                type="range"
                min={-12}
                max={6}
                step={0.5}
                value={eq.preampDb}
                aria-label="Предусиление эквалайзера"
                onChange={(event) => player.setEqualizerPreamp(Number(event.target.value))}
              />
            </label>
          </div>
        </details>

        {/* Сохранение пользовательского профиля + закрытие */}
        <div className="flex flex-col gap-2.5 border-t border-line pt-3 sm:flex-row sm:items-center sm:justify-between">
          {saving ? (
            <form onSubmit={saveProfile} className="flex flex-1 flex-col gap-2 sm:flex-row">
              <input
                autoFocus
                maxLength={32}
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Например: Мои наушники"
                aria-label="Название профиля эквалайзера"
                className={cn(inputCls, "min-w-0 flex-1 !py-2 text-sm")}
              />
              <button
                type="submit"
                disabled={!name.trim()}
                className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-bold text-accent-ink disabled:opacity-50"
              >
                <Check size={15} /> Сохранить
              </button>
              <button
                type="button"
                onClick={() => {
                  setSaving(false);
                  setName("");
                }}
                className={cn(btnGhost, "!py-2 text-xs")}
              >
                Отмена
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => setSaving(true)}
              className={cn(btnGhost, "min-h-10 justify-center !py-2 text-xs")}
            >
              <Save size={14} /> Сохранить как свой профиль
            </button>
          )}

          {!saving && (
            <button
              type="button"
              onClick={onClose}
              className="min-h-10 rounded-xl bg-surface-2 px-4 text-xs font-bold text-ink transition hover:bg-accent hover:text-accent-ink"
            >
              Готово
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
