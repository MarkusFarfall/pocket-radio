import { lazy, Suspense, useState } from "react";
import { Activity, Check, Monitor, Moon, Sparkles, Sun } from "lucide-react";
import { cn } from "../../../utils/cn";
import { ACCENT_PRESETS, DYNAMIC_BG_PALETTES, DYNAMIC_BG_SCENES, type DynamicBgQuality, type DynamicBgSceneId, type DynamicBgScope, type MeshPresetMode, type PulsarShapeMode, setAppearance, useAppearance, useDynamicPalette } from "../../theme";
import { useDynamicBgStatus } from "../../ui/DynamicBackground";
import { Segmented, SettingGroup, SettingRow, Slider, Toggle } from "../../ui/primitives";
import { Advanced } from "./shared";

const LazyDynamicBackground = lazy(() => import("../../ui/DynamicBackground").then((m) => ({ default: m.DynamicBackground })));

function scenePreviewGradient(id: DynamicBgSceneId, bg: string, c1: string, c2: string, c3: string): string {
  if (id === "aurora") return `radial-gradient(ellipse 90% 80% at 22% 28%, ${c1}, transparent 60%), radial-gradient(ellipse 85% 75% at 78% 72%, ${c2}, transparent 62%), radial-gradient(circle at 55% 40%, ${c3}66, transparent 58%), ${bg}`;
  if (id === "pulsar") return `radial-gradient(circle at 50% 50%, ${c1}ee 0%, ${c2}aa 24%, ${c3}44 46%, transparent 72%), radial-gradient(circle at 30% 25%, ${c3}55, transparent 55%), ${bg}`;
  if (id === "terrain") return `linear-gradient(180deg, ${bg} 0%, ${c3}55 48%, ${c2}aa 74%, ${c1}cc 100%)`;
  return `radial-gradient(circle at 50% 50%, ${c3} 0% 10%, ${bg} 11% 34%, ${c1}44 35% 36%, ${bg} 37% 50%, ${c2}55 51% 52%, ${bg} 53% 68%, ${c1}33 69% 70%, ${bg} 71%), ${bg}`;
}

export function Appearance() {
  const ap = useAppearance();
  const activeDynPal = useDynamicPalette();
  const dynStatus = useDynamicBgStatus();
  const [hoverScene, setHoverScene] = useState<DynamicBgSceneId | null>(null);

  const statusBadgeText =
    dynStatus.state === "frozen"
      ? "Заморожен в фоне · 0% GPU"
      : dynStatus.state === "eco-bg"
        ? `Эко-фон · ${dynStatus.fps} FPS`
        : ap.dynamicBgQuality === "auto"
          ? `Авто: ${dynStatus.tierLabel} · ${dynStatus.fps} FPS`
          : `${dynStatus.tierLabel} · ${dynStatus.fps} FPS`;

  return (
    <>
      <SettingGroup title="Динамический фон">
        <SettingRow
          icon={Sparkles}
          title="Динамический фон"
          desc="Аудио-реактивный WebGL-холст с плавным перетеканием цветов под музыку, касания и тему интерфейса — на фоне приложения и в полноэкранном плеере."
        >
          <Toggle
            checked={ap.dynamicBg}
            onChange={(v) => setAppearance({ dynamicBg: v })}
            label="Динамический фон"
          />
        </SettingRow>

        <SettingRow
          title="Сцена визуализации"
          desc={
            ap.dynamicBg
              ? "Превью живые: наведите на карточку, чтобы посмотреть сцену в движении. Нажмите, чтобы выбрать."
              : "Фон сейчас выключен, поэтому превью статичны. Нажмите на сцену — динамический фон включится с ней."
          }
          stack
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {DYNAMIC_BG_SCENES.map((sc, idx) => {
              const selected = ap.dynamicBgScene === sc.id;
              const live = hoverScene === sc.id;
              return (
                <button
                  type="button"
                  key={sc.id}
                  onPointerEnter={(e) => {
                    if (e.pointerType === "mouse") setHoverScene(sc.id);
                  }}
                  onPointerLeave={() => setHoverScene((cur) => (cur === sc.id ? null : cur))}
                  onFocus={(e) => {
                    if (e.currentTarget.matches(":focus-visible")) setHoverScene(sc.id);
                  }}
                  onBlur={() => setHoverScene((cur) => (cur === sc.id ? null : cur))}
                  onClick={() => {
                    setHoverScene(null);
                    setAppearance({ dynamicBg: true, dynamicBgScene: sc.id });
                  }}
                  aria-pressed={ap.dynamicBg && selected}
                  className={cn(
                    "group relative flex flex-col overflow-hidden rounded-2xl border p-2.5 text-left transition-[transform,border-color,background-color,box-shadow] active:scale-[0.985]",
                    ap.dynamicBg && selected
                      ? "border-ink bg-tint-soft shadow-[0_12px_28px_-14px_rgb(0_0_0/0.28)]"
                      : "border-line bg-surface/70 hover:border-ink/40 hover:bg-surface-2/70"
                  )}
                >
                  <div
                    className="relative aspect-[16/9] w-full overflow-hidden rounded-xl border border-black/10 dark:border-white/10"
                    style={{
                      background: scenePreviewGradient(sc.id, activeDynPal.bg, activeDynPal.primary, activeDynPal.secondary, activeDynPal.accent),
                    }}
                  >
                    {live && (
                      <Suspense fallback={null}>
                        <LazyDynamicBackground
                          variant="preview"
                          scene={sc.id}
                          palette={activeDynPal}
                          pulsarShape={ap.dynamicBgPulsarShape}
                          meshPreset={ap.dynamicBgMeshPreset}
                          demoPulse
                          className="absolute inset-0"
                        />
                      </Suspense>
                    )}
                    <div className="pointer-events-none absolute inset-x-2.5 top-2.5 flex items-center justify-between gap-2">
                      <span className="rounded-full bg-black/62 px-2 py-0.5 text-[0.65rem] font-bold tracking-wide text-white">
                        0{idx + 1} · {sc.badge}
                      </span>
                      {ap.dynamicBg && selected && (
                        <span className="grid h-6 w-6 place-items-center rounded-full bg-tint text-tint-ink shadow">
                          <Check size={13} strokeWidth={3} />
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="mt-2.5 flex items-center justify-between gap-2 px-0.5">
                    <span className="font-display text-sm font-bold tracking-tight">{sc.name}</span>
                    {!ap.dynamicBg && selected && (
                      <span className="text-[0.68rem] font-semibold text-muted">Нажмите, чтобы включить</span>
                    )}
                  </div>
                  <p className="mt-1 px-0.5 text-xs leading-relaxed text-muted">{sc.desc}</p>
                </button>
              );
            })}
          </div>
        </SettingRow>

        {ap.dynamicBgScene === "mesh" && (
          <SettingRow
            title="Стиль сетки «Obsidian Liquid Mesh»"
            desc="Обсидиан — глубокое жидкое стекло с мягкими линиями, Шёлк — плавные блики без сетки, Контур — чёткие топографические изолинии (также работает двойной клик в полном плеере)"
            stack
          >
            <Segmented
              className="w-full sm:w-auto"
              value={ap.dynamicBgMeshPreset}
              onChange={(v) => setAppearance({ dynamicBgMeshPreset: v as MeshPresetMode })}
              options={[
                { id: "obsidian", label: "Обсидиан" },
                { id: "silk", label: "Шёлк" },
                { id: "contour", label: "Контур" },
              ]}
            />
          </SettingRow>
        )}

        {ap.dynamicBgScene === "pulsar" && (
          <SettingRow
            title="Форма 3D-облака «Пульсар»"
            desc="В режиме «Авто» частицы плавно перетекают между сферой, спиральной галактикой и торическим узлом (также работает двойной клик в полном плеере)"
            stack
          >
            <Segmented
              className="w-full sm:w-auto"
              value={ap.dynamicBgPulsarShape}
              onChange={(v) => setAppearance({ dynamicBgPulsarShape: v as PulsarShapeMode })}
              options={[
                { id: "auto", label: "Автоморфинг" },
                { id: "sphere", label: "Сфера" },
                { id: "galaxy", label: "Галактика" },
                { id: "torus", label: "Тор-узел" },
              ]}
            />
          </SettingRow>
        )}

        <Advanced>
        <SettingRow
          title="Палитра динамического фона"
          desc="Плавный кроссфейд оттенков шейдера и элементов интерфейса. «По станции» автоматически перекрашивает фон при переключении радиостанций и смене светлой/тёмной темы."
          stack
        >
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            <button
              type="button"
              onClick={() => setAppearance({ dynamicBgPalette: "station" })}
              aria-pressed={ap.dynamicBgPalette === "station"}
              className={cn(
                "flex items-center gap-2.5 rounded-xl border p-2 text-left transition active:scale-95",
                ap.dynamicBgPalette === "station" ? "border-ink bg-tint-soft" : "border-line hover:bg-surface-2"
              )}
            >
              <span
                className="h-7 w-7 shrink-0 rounded-full ring-1 ring-black/10 dark:ring-white/15"
                style={{
                  background:
                    "conic-gradient(from 0deg, oklch(.78 .17 0), oklch(.78 .17 90), oklch(.78 .17 180), oklch(.78 .17 270), oklch(.78 .17 360))",
                }}
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-bold">По станции</span>
                <span className="block truncate text-[0.65rem] text-muted">Авто · со сменой темы</span>
              </span>
            </button>

            {DYNAMIC_BG_PALETTES.map((pal) => {
              const active = ap.dynamicBgPalette === pal.id;
              return (
                <button
                  type="button"
                  key={pal.id}
                  onClick={() => setAppearance({ dynamicBgPalette: pal.id })}
                  aria-pressed={active}
                  className={cn(
                    "flex items-center gap-2.5 rounded-xl border p-2 text-left transition active:scale-95",
                    active ? "border-ink bg-tint-soft" : "border-line hover:bg-surface-2"
                  )}
                >
                  <span
                    className="grid h-7 w-7 shrink-0 place-items-center rounded-full ring-1 ring-black/10 dark:ring-white/15"
                    style={{
                      background: `linear-gradient(135deg, ${pal.bg} 22%, ${pal.primary} 60%, ${pal.secondary})`,
                    }}
                  >
                    {active && <Check size={13} strokeWidth={3} className={pal.isLight ? "text-slate-900" : "text-white"} />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-bold">{pal.name}</span>
                    <span className="block truncate text-[0.65rem] text-muted">
                      {pal.isLight ? "Светлая" : "Тёмная"} · {pal.hint}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </SettingRow>

        <SettingRow
          title="Синхронизация с темой интерфейса"
          desc="При выборе палитры плавно переключать светлый/тёмный режим, стеклянные карточки и акцентный цвет кнопок"
        >
          <Toggle
            checked={ap.dynamicBgSyncTheme}
            onChange={(v) => setAppearance({ dynamicBgSyncTheme: v })}
            label="Синхронизация с темой интерфейса"
          />
        </SettingRow>

        <SettingRow
          title="Частота кадров фона"
          desc="«Авто» выбирает 30 или 60 FPS в зависимости от нагрузки."
          stackMobile
        >
          <Segmented
            ariaLabel="Частота кадров фона"
            value={String(ap.dynamicBgFps)}
            onChange={(v) => setAppearance({ dynamicBgFps: v === "60" ? 60 : v === "30" ? 30 : "auto" })}
            options={[
              { id: "auto", label: "Авто" },
              { id: "30", label: "30 FPS" },
              { id: "60", label: "60 FPS" },
            ]}
          />
        </SettingRow>

        {ap.dynamicBg && (
          <>
            <SettingRow
              title="Качество и энергосбережение"
              desc="В режиме «Авто» фон подстраивает детализацию под выбранную частоту кадров. В скрытой вкладке отрисовка останавливается."
              stack
            >
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <Segmented
                  className="w-full sm:w-auto"
                  value={ap.dynamicBgQuality}
                  onChange={(v) => setAppearance({ dynamicBgQuality: v as DynamicBgQuality })}
                  options={[
                    { id: "auto", label: "Авто (по FPS)" },
                    { id: "high", label: "Высокое" },
                    { id: "medium", label: "Среднее" },
                    { id: "low", label: "Эко" },
                  ]}
                />
                <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface-2 px-3 py-1 text-xs font-semibold text-muted tnum">
                  <Activity size={13} className="text-accent" />
                  {statusBadgeText}
                </span>
              </div>
            </SettingRow>

            <SettingRow
              title="Где показывать"
              desc="В полноэкранном плеере также доступны кнопки «Режим погружения» (H) и «Во весь экран» (F)"
              stack
            >
              <Segmented
                className="w-full sm:w-auto"
                value={ap.dynamicBgScope}
                onChange={(v) => setAppearance({ dynamicBgScope: v as DynamicBgScope })}
                options={[
                  { id: "everywhere", label: "Везде: фон и плеер" },
                  { id: "stage", label: "Только в полном плеере" },
                ]}
              />
            </SettingRow>

        <SettingRow
          title="Размытость стекла"
          desc="Насколько сильно живой фон просвечивает сквозь карточки, панели и модальные окна. Меньше размытие — выше скорость на слабых устройствах."
          stack
        >
              <div className="flex items-center gap-3">
                <span className="text-xs text-muted">Резко</span>
                <Slider
                  label="Размытость стекла интерфейса"
                  value={ap.dynamicBgBlur}
                  min={0}
                  max={100}
                  onChange={(v) => setAppearance({ dynamicBgBlur: v })}
                />
                <span className="w-10 shrink-0 text-right text-xs font-bold tnum">
                  {ap.dynamicBgBlur}%
                </span>
              </div>
            </SettingRow>
          </>
        )}
        </Advanced>
      </SettingGroup>

      <SettingGroup title="Режим">
        <SettingRow title="Светлая или тёмная" desc="«Системная» следует настройкам устройства" stack>
          <Segmented
            className="w-full sm:w-auto"
            value={ap.mode}
            onChange={(mode) => setAppearance({ mode })}
            options={[
              { id: "light", label: "Светлая", icon: Sun },
              { id: "dark", label: "Тёмная", icon: Moon },
              { id: "system", label: "Системная", icon: Monitor },
            ]}
          />
        </SettingRow>
        <SettingRow title="Цвет интерфейса" desc="По умолчанию интерфейс перекрашивается под играющую станцию. Можно зафиксировать свой оттенок." stack>
          <div className="flex flex-wrap items-center gap-2.5">
            <button onClick={() => setAppearance({ accentHue: null })} className={cn("chip", ap.accentHue === null && "is-on")}>
              <span className="h-4 w-4 rounded-full" style={{ background: "conic-gradient(from 0deg, oklch(.8 .16 0), oklch(.8 .16 90), oklch(.8 .16 180), oklch(.8 .16 270), oklch(.8 .16 360))" }} /> По станции
            </button>
            {ACCENT_PRESETS.map((a) => (
              <button
                key={a.hue}
                onClick={() => setAppearance({ accentHue: a.hue })}
                aria-label={a.name}
                title={a.name}
                aria-pressed={ap.accentHue === a.hue}
                className={cn("grid h-9 w-9 place-items-center rounded-full ring-2 ring-offset-2 ring-offset-surface transition-all duration-300 hover:scale-110 active:scale-90", ap.accentHue === a.hue ? "ring-ink" : "ring-transparent")}
                style={{ background: `oklch(0.84 0.17 ${a.hue})`, transitionTimingFunction: "var(--spring)" }}
              >
                {ap.accentHue === a.hue && <Check size={16} strokeWidth={3} style={{ color: `oklch(0.2 0.05 ${a.hue})` }} />}
              </button>
            ))}
          </div>
        </SettingRow>
        <SettingRow title="Окрашивать по станции" desc="Плавная смена цвета при переключении станций">
          <Toggle checked={ap.tintByStation} onChange={(v) => setAppearance({ tintByStation: v })} label="Окрашивать по станции" />
        </SettingRow>
      </SettingGroup>
      <Advanced>
      <SettingGroup title="Форма и размер">
        <SettingRow title="Скругления" desc="Карточки, кнопки и обложки" stack>
          <Segmented
            className="w-full sm:w-auto"
            value={String(ap.radius)}
            onChange={(v) => setAppearance({ radius: Number(v) as 0.5 | 1 | 1.5 })}
            options={[
              { id: "0.5", label: "Острые" },
              { id: "1", label: "Мягкие" },
              { id: "1.5", label: "Круглые" },
            ]}
          />
        </SettingRow>
        <SettingRow title="Размер интерфейса" desc="Масштаб всего текста и отступов" stack>
          <Segmented
            className="w-full sm:w-auto"
            value={String(ap.fontSize)}
            onChange={(v) => setAppearance({ fontSize: Number(v) as 15 | 16 | 17 })}
            options={[
              { id: "15", label: "Компактный" },
              { id: "16", label: "Стандарт" },
              { id: "17", label: "Крупный" },
            ]}
          />
        </SettingRow>
        <SettingRow title="Меньше анимаций" desc="Экономит батарею и убирает движение">
          <Toggle checked={ap.reduceMotion} onChange={(v) => setAppearance({ reduceMotion: v, reduceMotionTouched: true })} label="Меньше анимаций" />
        </SettingRow>
      </SettingGroup>
      </Advanced>
      <SettingGroup title="Плеер">
        <SettingRow title="Движение обложки" desc="Что происходит вокруг обложки, пока играет музыка" stack>
          <div className="grid grid-cols-3 gap-2 sm:gap-2.5">
            {(
              [
                ["rings", "Кольца", "Расходящиеся волны"],
                ["drift", "Дрейф", "Плавающий цвет"],
                ["still", "Тишина", "Без движения"],
              ] as const
            ).map(([id, l, d]) => (
              <button
                key={id}
                onClick={() => setAppearance({ artMotion: id })}
                aria-pressed={ap.artMotion === id}
                className={cn("min-w-0 rounded-2xl border p-2 text-left transition active:scale-95 sm:p-2.5", ap.artMotion === id ? "border-ink bg-tint-soft" : "border-line hover:bg-surface-2")}
              >
                <div className="relative">
                  <div data-art={id} className="art aspect-[4/3] w-full !rounded-xl" data-playing="true" style={{ ["--h" as string]: "var(--tint-h)" }}>
                    {id === "rings" && [0, 1, 2].map((i) => <span key={i} className="art-ring !block" style={{ ["--i" as string]: i }} />)}
                    {id === "drift" && (
                      <>
                        <span className="art-blob a !block" />
                        <span className="art-blob b !block" />
                      </>
                    )}
                  </div>
                </div>
                <div className="mt-2 truncate text-xs font-bold sm:text-sm">{l}</div>
                <div className="line-clamp-2 text-[0.68rem] leading-tight text-muted sm:text-xs">{d}</div>
              </button>
            ))}
          </div>
        </SettingRow>
      </SettingGroup>
    </>
  );
}
