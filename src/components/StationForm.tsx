import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { ArrowLeft, ArrowRight, Activity, AlertTriangle, CircleCheck, CircleX, ClipboardPaste, Loader2, Play, QrCode, X } from "lucide-react";
import { probeStream, type ProbeResult } from "../lib/probe";
import type { Draft, Station, StreamKind } from "../lib/types";
import {
  GENRES,
  MOODS,
  TEMPLATES,
  guessKind,
  mixedContentRisk,
  normalizeUrl,
  parseShare,
  validUrl,
} from "../lib/templates";
import { saveStation } from "../lib/db";
import { toast } from "../lib/toast";
import { cn } from "../utils/cn";
import { Cover, Field, Modal, btnGhost, btnPrimary, inputCls } from "./ui";
import { GLYPHS, GLYPH_KEYS } from "../lib/glyphs";
import { KindIcon } from "./kind";
import "./station-form.css";

interface Props {
  open: boolean;
  editing: Station | null;
  draft: Draft | null;
  stations: Station[];
  onClose: () => void;
  onSaved: (s: Station, play: boolean) => void;
  onScan: () => void;
}

/** Тексты шагов для индикатора */
const STEP_NAMES = ["Поток", "О станции"];

export function StationForm({ open, editing, draft, stations, onClose, onSaved, onScan }: Props) {
  const [step, setStep] = useState<1 | 2>(1);
  const [kind, setKind] = useState<StreamKind>("http");
  const [kindPicked, setKindPicked] = useState(false);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [genre, setGenre] = useState("");
  const [mood, setMood] = useState("");
  const [city, setCity] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState("");
  const [icon, setIcon] = useState("");
  const [note, setNote] = useState("");
  const [bitrate, setBitrate] = useState(128);
  const [moreOpen, setMoreOpen] = useState(false);
  const [tried, setTried] = useState(false);
  const [probe, setProbe] = useState<ProbeResult | "busy" | null>(null);

  useEffect(() => {
    if (!open) return;
    setProbe(null);
    setStep(1);
    setMoreOpen(false);
    const src: Draft = editing ?? draft ?? {};
    const k = src.kind ?? (src.url ? guessKind(normalizeUrl(src.url)) : "http");
    setKind(k);
    setKindPicked(!!editing || !!src.kind);
    setName(src.name ?? "");
    setUrl(src.url ?? "");
    setGenre(src.genre ?? "");
    setMood(src.mood ?? "");
    setCity(src.city ?? "");
    setTags(src.tags ?? []);
    setTagInput("");
    setIcon(src.icon?.startsWith("g:") ? src.icon : "");
    setNote(src.note ?? "");
    setBitrate(src.bitrate ?? TEMPLATES.find((t) => t.kind === k)?.bitrate ?? 128);
    setTried(false);
  }, [open, editing, draft]);

  const tpl = TEMPLATES.find((t) => t.kind === kind) ?? {
    kind: "lan" as const,
    label: "Локальная сеть",
    short: "Внутренний аудиопоток",
    placeholder: "http://192.168.1.10:8000/stream",
    hint: "Прямой поток в локальной сети. Устройство должно быть подключено к той же сети.",
    bitrate: 128,
  };
  const urlOk = validUrl(url);
  const norm = urlOk ? normalizeUrl(url) : "";
  const dup = useMemo(() => (norm ? stations.find((s) => s.url === norm && s.id !== editing?.id) : undefined), [norm, stations, editing]);
  const mixed = urlOk && mixedContentRisk(norm);

  const pickKind = (k: StreamKind) => {
    setKind(k);
    setKindPicked(true);
    setBitrate(TEMPLATES.find((t) => t.kind === k)!.bitrate);
  };

  const runProbe = async () => {
    setProbe("busy");
    setProbe(await probeStream(norm, kind));
  };

  const onUrl = (v: string) => {
    setUrl(v);
    setProbe(null);
    if (!kindPicked && validUrl(v)) {
      const g = guessKind(normalizeUrl(v));
      if (g !== kind) {
        setKind(g);
        setBitrate(TEMPLATES.find((t) => t.kind === g)?.bitrate ?? 128);
      }
    }
  };

  const addTag = (raw: string) => {
    const t = raw.trim().replace(/^#/, "");
    if (t && !tags.includes(t) && tags.length < 12) setTags([...tags, t]);
    setTagInput("");
  };

  const pasteLink = async () => {
    let text = "";
    try {
      text = await navigator.clipboard.readText();
    } catch {
      text = window.prompt("Вставьте ссылку на станцию или поток") ?? "";
    }
    const d = text ? parseShare(text) : null;
    if (!d) return toast("В буфере нет ссылки на станцию или поток", "error");
    const k = d.kind ?? guessKind(normalizeUrl(d.url ?? ""));
    setKind(k);
    setKindPicked(!!d.kind);
    setUrl(d.url ?? "");
    if (d.name) setName(d.name);
    if (d.genre) setGenre(d.genre);
    if (d.mood) setMood(d.mood);
    if (d.city) setCity(d.city);
    if (d.tags) setTags(d.tags);
    if (d.icon) setIcon(d.icon);
    if (d.note) setNote(d.note);
    setBitrate(d.bitrate ?? TEMPLATES.find((t) => t.kind === k)!.bitrate);
    toast("Данные подставлены из ссылки", "ok");
  };

  const submit = async (play: boolean) => {
    setTried(true);
    if (!urlOk) {
      setStep(1);
      return;
    }
    const pending = tagInput.trim().replace(/^#/, "");
    const finalTags = pending && !tags.includes(pending) ? [...tags, pending] : tags;
    const s = await saveStation({ name, url: norm, kind, genre, mood, city, tags: finalTags, icon, note, bitrate, logo: editing?.logo ?? draft?.logo }, editing ?? undefined);
    toast(editing ? "Станция обновлена" : `«${s.name}» добавлена`, "ok");
    onSaved(s, play);
  };

  const title = (
    <div className="flex flex-col gap-2">
      <span>{editing ? "Редактировать станцию" : "Новая станция"}</span>
      <span className="flex items-center gap-1.5" aria-hidden="true">
        {[1, 2].map((n) => (
          <span key={n} className={cn("stf-dot h-1.5 rounded-full", step === n ? "w-6 bg-accent" : "w-1.5 bg-line")} />
        ))}
        <span className="ml-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-muted">
          {STEP_NAMES[step - 1]}
        </span>
      </span>
    </div>
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={title}
      footer={
        step === 1 ? (
          <div className="flex flex-wrap items-center justify-between gap-4">
            {!editing && (
              <button className={cn(btnGhost, "h-11 px-5")} onClick={onScan}>
                <QrCode size={16} /> QR
              </button>
            )}
            <button className={cn(btnPrimary, "ml-auto h-11 px-5")} onClick={() => setStep(2)} disabled={!urlOk}>
              Дальше <ArrowRight size={16} />
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-start justify-between gap-4">
            <button className={cn(btnGhost, "h-11 w-11 px-0 sm:w-auto sm:px-5")} onClick={() => setStep(1)} aria-label="Назад" title="Назад">
              <ArrowLeft size={16} />
              <span className="hidden sm:inline">Назад</span>
            </button>
            <div className="flex flex-1 flex-wrap items-center justify-end gap-4">
              <button className={cn(btnGhost, "h-11 px-5")} onClick={() => submit(false)}>
                Сохранить
              </button>
              {!editing && (
                <button className={cn(btnPrimary, "h-11 px-5")} onClick={() => submit(true)}>
                  <Play size={16} className="fill-current" /> Слушать
                </button>
              )}
            </div>
          </div>
        )
      }
    >
      {/* Шаг 1 — источник: слева адрес и проверка, справа тип потока */}
      {step === 1 && (
        <div key="s1" className="stf-step grid grid-cols-1 space-y-4 px-6 py-4 sm:p-8">
          {!editing && (
            <div className="stf-in grid grid-cols-1 gap-2 sm:grid-cols-2" style={{ "--i": 0 } as CSSProperties}>
              <button className={btnGhost} onClick={pasteLink}>
                <ClipboardPaste size={16} /> Вставить ссылку
              </button>
              <button className={btnGhost} onClick={onScan}>
                <QrCode size={16} /> Сканировать QR
              </button>
            </div>
          )}

          <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_230px]">
            <div className="stf-in space-y-3" style={{ "--i": 1 } as CSSProperties}>
              <div className="stf-kicker">01 · Адрес потока</div>
              <Field label="Адрес потока *">
                <input
                  className={cn(inputCls, "py-3 font-mono text-[15px]", tried && !urlOk && "border-bad ring-2 ring-bad/20")}
                  value={url}
                  onChange={(e) => onUrl(e.target.value)}
                  placeholder={tpl.placeholder}
                  inputMode="url"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  autoFocus={!editing}
                />
              </Field>
              {tried && !urlOk && <p className="text-xs font-medium text-bad">Введите корректный http(s)-адрес</p>}

              {urlOk && kind !== "vod" && (
                <div className="flex flex-wrap items-center gap-2.5">
                  <button type="button" onClick={runProbe} disabled={probe === "busy"} className="inline-flex items-center gap-1.5 rounded-lg bg-surface-2 px-3 py-1.5 text-xs font-semibold transition hover:brightness-95 disabled:opacity-60">
                    {probe === "busy" ? <Loader2 size={14} className="animate-spin" /> : <Activity size={14} />} Проверить поток
                  </button>
                  <span className="stf-pop inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-xs font-semibold text-ink">
                    <KindIcon kind={kind} size={13} className="text-accent" />
                    {tpl.label}
                  </span>
                  {probe && probe !== "busy" && (
                    <span className={cn("stf-pop inline-flex items-center gap-1.5 text-xs font-semibold", probe.ok ? "text-ok" : "text-bad")}>
                      {probe.ok ? <CircleCheck size={14} /> : <CircleX size={14} />}
                      {probe.message} · {probe.ms} мс
                    </span>
                  )}
                </div>
              )}
              {dup && (
                <p className="stf-pop flex items-center gap-1.5 text-xs font-medium text-amber-600 dark:text-amber-400">
                  <AlertTriangle size={14} /> Такой адрес уже есть: «{dup.name}»
                </p>
              )}
              {mixed && (
                <div className="stf-pop flex gap-2.5 rounded-2xl bg-amber-500/12 p-3 text-xs leading-relaxed text-amber-700 dark:text-amber-300">
                  <AlertTriangle size={16} className="mt-0.5 shrink-0" />
                  <span>
                    Приложение открыто по https, а поток по http — браузер может его заблокировать. Используйте https-адрес потока.
                  </span>
                </div>
              )}
              <p className="text-xs leading-relaxed text-muted">{tpl.hint}</p>
            </div>

            <div className="stf-in" style={{ "--i": 2 } as CSSProperties}>
              <div className="stf-kicker mb-2.5">02 · Тип потока</div>
              <div className="flex flex-col gap-1.5">
                {TEMPLATES.map((t) => {
                  const on = kind === t.kind;
                  return (
                    <button
                      key={t.kind}
                      onClick={() => pickKind(t.kind)}
                      aria-pressed={on}
                      className={cn(
                        "flex items-center gap-2.5 rounded-xl border p-2.5 text-left transition active:scale-[0.98]",
                        on ? "border-accent bg-accent/10" : "border-line bg-bg hover:bg-surface-2"
                      )}
                    >
                      <KindIcon kind={t.kind} size={16} className={on ? "shrink-0 text-accent" : "shrink-0 text-muted"} />
                      <span className="min-w-0">
                        <span className={cn("block text-[13px] leading-tight", on ? "font-bold text-ink" : "font-semibold text-ink/80")}>{t.label}</span>
                        <span className="block truncate text-[10.5px] leading-tight text-muted">{t.short}</span>
                      </span>
                      <span className={cn("ml-auto h-1.5 w-1.5 shrink-0 rounded-full transition", on ? "stf-pop bg-accent" : "bg-transparent")} />
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Шаг 2 — описание: слева живой предпросмотр + значки, справа поля */}
      {step === 2 && (
        <div key="s2" className="stf-step grid grid-cols-1 gap-5 px-6 py-4 sm:p-8 md:grid-cols-[230px_minmax(0,1fr)]">
          <div className="space-y-3.5 md:space-y-4">
            <div className="stf-preview stf-in flex items-center gap-3 p-3 text-left md:block md:p-4 md:text-center" style={{ "--i": 0 } as CSSProperties}>
              <Cover s={{ name: name || "Станция", icon, genre, tags, kind, logo: editing?.logo ?? draft?.logo }} size={96} className="stf-preview-cover shrink-0 rounded-2xl" />
              <span className="min-w-0 md:block">
                <span className="block truncate text-sm font-bold text-ink">{name || "Новая станция"}</span>
                <span className="block truncate text-xs text-muted">{[genre, city].filter(Boolean).join(" · ") || tpl.label}</span>
                <span className="stf-kicker mt-3.5 hidden md:flex">Так это будет выглядеть</span>
              </span>
            </div>

            <div className="stf-in" style={{ "--i": 2 } as CSSProperties}>
              <div className="stf-kicker mb-2">Значок обложки</div>
              <div className="stf-glyphs flex gap-1.5 overflow-x-auto pb-1 md:grid md:grid-cols-4 md:overflow-visible md:pb-0">
                <button
                  type="button"
                  onClick={() => setIcon("")}
                  title="Автоматически"
                  aria-label="Автоматический значок"
                  className={cn("stf-glyph flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[10.5px] font-bold transition active:scale-90", icon === "" ? "bg-ink text-bg" : "bg-bg text-muted ring-1 ring-line hover:text-ink")}
                >
                  Авто
                </button>
                {GLYPH_KEYS.map((k) => {
                  const G = GLYPHS[k].icon;
                  const on = icon === `g:${k}`;
                  return (
                    <button
                      type="button"
                      key={k}
                      onClick={() => setIcon(`g:${k}`)}
                      title={GLYPHS[k].label}
                      aria-label={GLYPHS[k].label}
                      className={cn("stf-glyph flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition active:scale-90", on ? "bg-accent text-accent-ink" : "bg-bg text-muted ring-1 ring-line hover:text-ink")}
                    >
                      <G size={16} />
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="space-y-4">
            <div className="stf-in" style={{ "--i": 1 } as CSSProperties}>
              <div className="stf-kicker mb-2">03 · Описание</div>
              <Field label="Название">
                <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="Например, «Ночной джаз»" autoFocus={!!editing} />
              </Field>
            </div>

            <div className="stf-in grid grid-cols-1 gap-4 sm:grid-cols-2" style={{ "--i": 2 } as CSSProperties}>
              <Field label="Жанр">
                <input className={inputCls} value={genre} onChange={(e) => setGenre(e.target.value)} placeholder="Выберите или впишите" />
                <span className="mt-1.5 flex flex-wrap gap-1">
                  {GENRES.slice(0, 8).map((g) => (
                    <button key={g} type="button" onClick={() => setGenre(genre === g ? "" : g)} className={cn("stf-pop rounded-md px-2 py-0.5 text-[11px] font-semibold transition", genre === g ? "bg-accent text-accent-ink" : "bg-surface-2 text-muted hover:text-ink")}>
                      {g}
                    </button>
                  ))}
                </span>
              </Field>
              <Field label="Настроение">
                <input className={inputCls} value={mood} onChange={(e) => setMood(e.target.value)} placeholder="Выберите или впишите" />
                <span className="mt-1.5 flex flex-wrap gap-1">
                  {MOODS.map((g) => (
                    <button key={g} type="button" onClick={() => setMood(mood === g ? "" : g)} className={cn("stf-pop rounded-md px-2 py-0.5 text-[11px] font-semibold transition", mood === g ? "bg-accent text-accent-ink" : "bg-surface-2 text-muted hover:text-ink")}>
                      {g}
                    </button>
                  ))}
                </span>
              </Field>
            </div>

            <div className="stf-in" style={{ "--i": 3 } as CSSProperties}>
              <Field label="Город / локация">
                <input className={inputCls} value={city} onChange={(e) => setCity(e.target.value)} placeholder="Москва, Берлин, Дом…" />
              </Field>
            </div>

            <div className="stf-in" style={{ "--i": 4 } as CSSProperties}>
              <Field label="Теги" hint="Enter или запятая — добавить тег">
                <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-line bg-bg p-2 transition focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/25">
                  {tags.map((t) => (
                    <span key={t} className="stf-pop inline-flex items-center gap-1 rounded-full bg-surface-2 py-1 pl-2.5 pr-1.5 text-sm">
                      #{t}
                      <button onClick={() => setTags(tags.filter((x) => x !== t))} className="rounded-full p-0.5 text-muted hover:text-ink" aria-label={`Удалить тег ${t}`}>
                        <X size={13} />
                      </button>
                    </span>
                  ))}
                  <input
                    className="min-w-[100px] flex-1 bg-transparent px-1.5 py-1 text-[15px] outline-none placeholder:text-muted/60"
                    value={tagInput}
                    placeholder={tags.length ? "" : "lofi, утро, дорога"}
                    onChange={(e) => {
                      const v = e.target.value;
                      if (v.includes(",")) v.split(",").forEach((p, i, a) => i < a.length - 1 && addTag(p)), setTagInput(v.split(",").pop() ?? "");
                      else setTagInput(v);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addTag(tagInput);
                      } else if (e.key === "Backspace" && !tagInput && tags.length) setTags(tags.slice(0, -1));
                    }}
                    onBlur={() => tagInput && addTag(tagInput)}
                  />
                </div>
              </Field>
            </div>

            <div className="stf-in" style={{ "--i": 5 } as CSSProperties}>
              <button
                type="button"
                onClick={() => setMoreOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-muted transition hover:text-ink"
                aria-expanded={moreOpen}
              >
                <span className={cn("transition-transform duration-200", moreOpen && "rotate-90")}>›</span> Ещё — заметка и битрейт
              </button>
              {moreOpen && (
                <div className="stf-in mt-3 grid grid-cols-1 gap-4 sm:grid-cols-[1fr_140px]">
                  <Field label="Заметка">
                    <textarea className={cn(inputCls, "min-h-[84px] resize-y")} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Что здесь играет, когда слушать…" />
                  </Field>
                  <Field label="Битрейт, кбит/с" hint="Для оценки трафика">
                    <input className={inputCls} type="number" min={16} max={1411} value={bitrate} onChange={(e) => setBitrate(Number(e.target.value) || 128)} />
                  </Field>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
