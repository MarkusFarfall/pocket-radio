import { useRef, useState, useSyncExternalStore } from "react";
import { Ear, RotateCcw, Save, Trash2 } from "lucide-react";
import { cn } from "../../utils/cn";
import { Modal, toast } from "../ui/Modal";
import { Toggle } from "../ui/primitives";
import {
  EQUALIZER_BANDS,
  EQUALIZER_MAX_DB,
  EQUALIZER_PREAMP_MAX_DB,
  EQUALIZER_PREAMP_MIN_DB,
  EQUALIZER_PRESETS,
} from "../../lib/equalizer";
import { player } from "../../lib/player";

const noopSubscribe = () => () => {};

const MAX = EQUALIZER_MAX_DB;
const fmt = (g: number) => (g > 0 ? "+" : g < 0 ? "−" : "") + Math.abs(g).toFixed(1).replace(/\.0$/, "");

/** Сглаженная кривая (Catmull-Rom → кубические Безье) в координатах 0..10 × 0..24 */
function curve(g: number[]) {
  const pts = g.map((v, i) => [i + 0.5, MAX - v] as const);
  let d = `M0 ${pts[0][1]} L${pts[0][0]} ${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    d += ` C${p1[0] + (p2[0] - p0[0]) / 6} ${p1[1] + (p2[1] - p0[1]) / 6} ${p2[0] - (p3[0] - p1[0]) / 6} ${p2[1] - (p3[1] - p1[1]) / 6} ${p2[0]} ${p2[1]}`;
  }
  return d + ` L10 ${pts[pts.length - 1][1]}`;
}

function Fader({ value, onChange, label }: { value: number; onChange: (v: number) => void; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const set = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    const k = 1 - (e.clientY - r.top) / r.height;
    onChange(Math.max(-MAX, Math.min(MAX, Math.round((k * 2 * MAX - MAX) * 2) / 2)));
  };
  const top = ((MAX - value) / (2 * MAX)) * 100;
  return (
    <div
      ref={ref}
      role="slider"
      aria-label={label}
      aria-valuemin={-MAX}
      aria-valuemax={MAX}
      aria-valuenow={value}
      tabIndex={0}
      className="relative mx-auto h-full w-full max-w-10 cursor-ns-resize touch-none before:absolute before:inset-y-0 before:-inset-x-0.5 before:content-[&quot;&quot;] sm:before:-inset-x-2"
      title="Двойной клик — сброс в 0 дБ"
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); set(e); }}
      onPointerMove={(e) => e.buttons && set(e)}
      onDoubleClick={() => onChange(0)}
      onKeyDown={(e) => {
        // Аудит v2 (A11Y): role="slider" обязан поддерживать стрелки обеих осей и Home/End
        const step = (d: number) => { e.preventDefault(); onChange(Math.max(-MAX, Math.min(MAX, value + d))); };
        if (e.key === "ArrowUp" || e.key === "ArrowRight") step(+0.5);
        else if (e.key === "ArrowDown" || e.key === "ArrowLeft") step(-0.5);
        else if (e.key === "Home") { e.preventDefault(); onChange(MAX); }
        else if (e.key === "End") { e.preventDefault(); onChange(-MAX); }
      }}
    >
      <span className="absolute inset-y-0 left-1/2 w-1.5 -translate-x-1/2 rounded-full bg-surface-2" />
      <span className="absolute left-1/2 w-1.5 -translate-x-1/2 rounded-full bg-tint transition-[top,height] duration-150" style={{ top: `${value >= 0 ? top : 50}%`, height: `${(Math.abs(value) / (2 * MAX)) * 100}%` }} />
      <span className="absolute left-1/2 h-5 w-6 -translate-x-1/2 -translate-y-1/2 rounded-md border border-line bg-surface shadow-[0_4px_12px_-2px_rgb(0_0_0/0.25)] transition-[top] duration-150 sm:h-6 sm:w-9 sm:rounded-lg" style={{ top: `${top}%` }}>
        <span className="absolute inset-x-1.5 top-1/2 h-0.5 -translate-y-1/2 rounded bg-accent sm:inset-x-2" />
      </span>
    </div>
  );
}

export function EqualizerModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const p = useSyncExternalStore(open ? player.subscribe : noopSubscribe, player.getState);
  const eq = p.equalizer;
  const [name, setName] = useState("");

  const handleClose = () => {
    player.endEqualizerComparison();
    onClose();
  };

  const currentPresetName =
    EQUALIZER_PRESETS.find((pr) => pr.id === eq.presetId)?.name ??
    eq.savedPresets.find((pr) => pr.id === eq.presetId)?.name ??
    null;

  const statusText = !eq.enabled
    ? "Эквалайзер выключен"
    : p.equalizerBypass
      ? "Слушаете оригинал — EQ отложен"
      : (p.equalizerAvailability === "unsupported" || p.equalizerAvailability === "unavailable") && p.station
        ? "Поток играет напрямую (сервер без CORS для эквалайзера)"
        : currentPresetName
          ? `Профиль: ${currentPresetName}`
          : "Свой профиль";

  const saveCustom = () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    if (player.saveEqualizerPreset(trimmed)) {
      setName("");
      toast(`Профиль «${trimmed}» сохранён`, "ok");
    }
  };

  return (
    <Modal
      open={open}
      onClose={handleClose}
      size="lg"
      eyebrow="Обработка тембра"
      title="Эквалайзер"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <button type="button" className="btn btn-ghost btn-sm sm:h-10 sm:px-4" onClick={() => { player.selectEqualizerPreset("flat"); player.setEqualizerPreamp(0); }}>
              <RotateCcw size={15} /> Сбросить
            </button>
            {eq.enabled && (
              <button
                type="button"
                className={cn("btn btn-sm sm:h-10 sm:px-4", p.equalizerBypass ? "btn-tint" : "btn-ghost")}
                aria-pressed={p.equalizerBypass}
                disabled={p.equalizerAvailability === "unsupported" || p.equalizerAvailability === "unavailable"}
                title={p.equalizerAvailability === "unsupported" || p.equalizerAvailability === "unavailable" ? "Этот поток не проходит через эквалайзер" : undefined}
                onClick={() => player.setEqualizerBypass(!p.equalizerBypass)}
              >
                <Ear size={15} /> {p.equalizerBypass ? "Вернуть EQ" : "Сравнить без EQ"}
              </button>
            )}
          </div>
          <button type="button" className="btn btn-tint btn-sm ml-auto sm:h-10 sm:px-5" onClick={handleClose}>Готово</button>
        </div>
      }
    >
      <div className="space-y-5 px-5 pb-6 md:px-6">
        <div className="flex items-center gap-4 rounded-2xl bg-surface-2 px-4 py-3">
          <div className="flex-1">
            <div className="text-[0.95rem] font-semibold">Включить эквалайзер</div>
            {/* Аудит v2 A11Y: изменения состояния EQ озвучиваются скринридером */}
            <p role="status" className="text-xs text-muted">{statusText}</p>
          </div>
          <Toggle checked={eq.enabled} onChange={(enabled) => player.updateEqualizer({ ...eq, enabled })} label="Включить эквалайзер" />
        </div>

        <div>
          <div className="eyebrow mb-2">Профили звучания</div>
          <div className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-1 pt-2 no-scrollbar md:mx-0 md:flex-wrap md:px-0">
            {EQUALIZER_PRESETS.map((pr) => (
              <button
                type="button"
                key={pr.id}
                aria-pressed={eq.presetId === pr.id}
                className={cn("chip !min-h-[2.5rem]", eq.presetId === pr.id && "is-on")}
                title={pr.description}
                onClick={() => player.selectEqualizerPreset(pr.id)}
              >
                {pr.name}
              </button>
            ))}
            {eq.savedPresets.map((pr) => (
              <span key={pr.id} className="relative inline-flex">
                <button type="button" aria-pressed={eq.presetId === pr.id} className={cn("chip !min-h-[2.5rem]", eq.presetId === pr.id && "is-on")} onClick={() => player.selectEqualizerPreset(pr.id)}>
                  {pr.name}
                </button>
                <button
                  type="button"
                  aria-label="Удалить профиль"
                  title="Удалить профиль"
                  className="before:absolute before:inset-0 before:-m-2.5 before:content-[&quot;&quot;] absolute -right-1.5 -top-1.5 grid h-6 w-6 place-items-center rounded-full bg-bad text-white"
                  onClick={() => {
                    const snap = pr;
                    player.deleteEqualizerPreset(pr.id);
                    toast(`Профиль «${pr.name}» удалён`, "info", {
                      label: "Вернуть",
                      run: () => player.restoreEqualizerPreset(snap),
                    });
                  }}
                >
                  <Trash2 size={11} />
                </button>
              </span>
            ))}
          </div>
        </div>

        <div className={cn("transition-opacity duration-300", (!eq.enabled || p.equalizerBypass) && "pointer-events-none opacity-40")}>
          <div className="mb-2 flex items-end justify-between">
            <div className="eyebrow">Частотные полосы (Гц)</div>
            <div className="text-xs text-muted">Тяните фейдер · двойной клик — 0 дБ</div>
          </div>
          <div className="card relative p-2.5 pb-2 sm:p-3 sm:pb-2">
            <div className="relative grid grid-cols-10 gap-0.5 sm:gap-1">
              <div className="pointer-events-none absolute inset-x-0 top-[1.9rem] h-[13.5rem]">
                {[0, 25, 50, 75, 100].map((t) => (
                  <span key={t} className={cn("absolute inset-x-0 border-t", t === 50 ? "border-line" : "border-dashed border-current/25")} style={{ top: `${t}%` }} />
                ))}
                <svg viewBox="0 0 10 24" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
                  <path d={curve(eq.gainsDb) + " L10 12 L0 12 Z"} fill="var(--tint)" opacity=".28" />
                  <path d={curve(eq.gainsDb)} fill="none" stroke="var(--ink)" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinecap="round" opacity=".85" style={{ transition: "d .3s" }} />
                </svg>
              </div>
              {EQUALIZER_BANDS.map((band, i) => {
                const val = eq.gainsDb[i] ?? 0;
                return (
                  <div key={band.hz} className="flex flex-col items-center gap-2">
                    <span className={cn("h-5 text-[0.62rem] font-bold tnum sm:text-[0.7rem]", val === 0 ? "text-muted" : "text-accent")}>{fmt(val)}</span>
                    <div className="h-[13.5rem] w-full">
                      <Fader
                        label={`Полоса ${band.label} Гц`}
                        value={val}
                        onChange={(v) => {
                          // Правка полосы — слушатель вернулся к обработке: сравнение больше не актуально
                          if (p.equalizerBypass) player.setEqualizerBypass(false);
                          player.setEqualizerBand(i, v);
                        }}
                      />
                    </div>
                    <span className="text-[0.64rem] font-semibold text-ink/85 sm:text-[0.72rem]">{band.label}</span>
                  </div>
                );
              })}
            </div>
            <div className="pointer-events-none absolute left-1 top-12 text-[0.55rem] font-bold text-ink/70">+12</div>
            <div className="pointer-events-none absolute bottom-[3.2rem] left-1 text-[0.55rem] font-bold text-ink/70">−12</div>
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <div className="card p-4">
            <div className="flex items-center justify-between">
              <div className="text-[0.92rem] font-semibold">Предусиление</div>
              <span className="text-sm font-bold text-accent tnum">{fmt(eq.preampDb)} дБ</span>
            </div>
            <input
              type="range"
              min={EQUALIZER_PREAMP_MIN_DB}
              max={EQUALIZER_PREAMP_MAX_DB}
              step={0.5}
              value={eq.preampDb}
              onChange={(e) => player.setEqualizerPreamp(Number(e.target.value))}
              aria-label="Предусиление"
              className="range mt-2"
              style={{ ["--p" as string]: `${((eq.preampDb - EQUALIZER_PREAMP_MIN_DB) / (EQUALIZER_PREAMP_MAX_DB - EQUALIZER_PREAMP_MIN_DB)) * 100}%` }}
            />
            <div className="mt-2 flex items-center justify-between gap-3 border-t border-line pt-3">
              <div>
                <div className="text-[0.88rem] font-semibold">Автозапас от перегруза</div>
                <div className="text-xs text-muted">Headroom: убирает хрип на громких пиках</div>
              </div>
              <Toggle checked={eq.autoHeadroom} onChange={(autoHeadroom) => player.updateEqualizer({ ...eq, autoHeadroom })} label="Автоматический запас" />
            </div>
          </div>
          <div className="card p-4">
            <div className="text-[0.92rem] font-semibold">Свой профиль</div>
            <div className="mt-2 flex gap-2">
              <input
                className="input"
                placeholder="Например: Мои наушники"
                aria-label="Название профиля эквалайзера"
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && saveCustom()}
              />
              <button
                className="btn btn-tint btn-icon shrink-0"
                disabled={!name.trim()}
                aria-label="Сохранить профиль"
                onClick={saveCustom}
              >
                <Save size={18} />
              </button>
            </div>
            <div className="mt-3 flex items-center justify-between gap-3 border-t border-line pt-3">
              <div>
                <div className="text-[0.88rem] font-semibold">Сравнить A/B</div>
                <div className="text-xs text-muted">Согласовать громкость с «до»</div>
              </div>
              <Toggle checked={eq.matchLevel} onChange={(matchLevel) => player.updateEqualizer({ ...eq, matchLevel })} label="Согласовать уровень A/B" />
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}
