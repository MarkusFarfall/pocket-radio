import { Check, Pause, Play } from "lucide-react";
import { cn } from "../../../utils/cn";
import { SCENES, type SceneId } from "../../../lib/ambientMeta";
import { player, usePlayer } from "../../../lib/player";
import { resilience, setResilience, useResilience, type RecoveryMode } from "../../../lib/resilience";
import { Eq, SettingGroup, SettingRow, Slider } from "../../ui/primitives";
import { SCENE_HUES, type SettingsProps } from "./shared";

/* ---------------------------- Без интернета ---------------------------- */
export function Offline({ onShowOffline, onShowRecovery }: SettingsProps) {
  const res = useResilience();
  const pl = usePlayer();
  const activeAmbientScene = pl.fallback?.kind === "ambient" ? (pl.fallback.scene as SceneId | undefined) : undefined;
  const volPct = Math.round(res.volume * 100);

  const recoveryOptions: [RecoveryMode, string, string][] = [
    ["ask", "Спросить", "Покажем окно выбора"],
    ["return", "В эфир", "Сразу вернёмся к станции"],
    ["stay", "Остаться", "Доиграем офлайн до конца"],
  ];

  const handleSceneClick = (id: SceneId) => {
    setResilience({ scene: id });
    if (activeAmbientScene === id && pl.status === "playing") {
      player.stop();
    } else {
      void resilience.startManual(id);
    }
  };

  return (
    <>
      <SettingGroup title="Что произойдёт при обрыве">
        <SettingRow
          title="При потере связи"
          desc="Если есть скачанные плейлисты — приложение предложит их, а если нет — мягко запустит генеративный эмбиент без интернета."
        />
        <SettingRow title="Когда интернет вернётся" desc="Что делать, когда связь снова появилась" stack>
          <div className="grid gap-2 sm:grid-cols-3">
            {recoveryOptions.map(([id, t, d]) => (
              <button
                key={id}
                onClick={() => setResilience({ recovery: id })}
                aria-pressed={res.recovery === id}
                className={cn("rounded-2xl border p-3 text-left transition active:scale-[0.97]", res.recovery === id ? "border-ink bg-tint-soft" : "border-line hover:bg-surface-2")}
              >
                <div className="flex items-center justify-between text-sm font-bold">
                  {t}
                  {res.recovery === id && <Check size={16} />}
                </div>
                <div className="mt-1 text-xs leading-snug text-muted">{d}</div>
              </button>
            ))}
          </div>
        </SettingRow>
        {(onShowOffline || onShowRecovery) && (
          <SettingRow title="Посмотреть окна" desc="Предпросмотр уведомлений о потере и возвращении связи" stackMobile>
            <div className="flex flex-wrap gap-2">
              {onShowOffline && <button className="btn btn-ghost btn-sm" onClick={onShowOffline}>Пропал</button>}
              {onShowRecovery && <button className="btn btn-ghost btn-sm" onClick={onShowRecovery}>Вернулся</button>}
            </div>
          </SettingRow>
        )}
      </SettingGroup>

      <section>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
          <div className="eyebrow" data-setting="Сцены эмбиента">Сцены эмбиента (нажмите, чтобы послушать)</div>
          <button
            className={cn("chip !h-7 !text-xs", res.scene === "auto" && "is-on")}
            onClick={() => setResilience({ scene: "auto" })}
          >
            Авто по жанру станции
          </button>
        </div>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4">
          {SCENES.map((s, i) => {
            const playingThis = activeAmbientScene === s.id && pl.status === "playing";
            const selected = res.scene === s.id;
            return (
              <button
                key={s.id}
                onClick={() => handleSceneClick(s.id)}
                aria-pressed={selected || playingThis}
                className={cn(
                  "hero-soft rise relative overflow-hidden rounded-3xl p-3.5 text-left transition active:scale-95",
                  (selected || playingThis) && "ring-2 ring-ink ring-offset-2 ring-offset-bg"
                )}
                style={{ ["--h" as string]: SCENE_HUES[s.id] ?? 195, ["--i" as string]: i }}
              >
                <div className="rings-bg absolute inset-0 opacity-70" />
                <div className="relative">
                  <span className="grid h-9 w-9 place-items-center rounded-full bg-current/10">
                    {playingThis ? <Eq active className="!h-3.5" /> : selected ? <Pause size={14} className="opacity-70" /> : <Play size={14} fill="currentColor" strokeWidth={0} className="ml-0.5" />}
                  </span>
                  <div className="mt-5 text-sm font-bold">{s.title}</div>
                  <div className="mt-0.5 line-clamp-2 text-xs leading-snug opacity-70">{s.desc}</div>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      <SettingGroup>
        <SettingRow title="Громкость эмбиента" desc={`${volPct}%`} stack>
          <Slider label="Громкость эмбиента" value={volPct} onChange={(v) => setResilience({ volume: v / 100 })} />
        </SettingRow>
      </SettingGroup>
    </>
  );
}
