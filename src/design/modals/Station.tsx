import { useEffect, useRef, useState } from "react";
import { Check, ClipboardPaste, Copy, ExternalLink, Heart, ListPlus, Loader2, Pencil, Play, Plus, QrCode, ScanLine, Share2, Square, Trash2, TriangleAlert, Activity, X } from "lucide-react";
import { cn } from "../../utils/cn";
import type { Draft, Station, StreamKind } from "../types";
import { Cover } from "../ui/Cover";
import { GLYPHS } from "../ui/glyphs";
import { Modal, toast } from "../ui/Modal";
import { Field } from "../ui/primitives";
import { KIND_INFO, KIND_LABEL } from "../util";
import { db } from "../../lib/db";
import { probeStream } from "../../lib/probe";
import { GENRES, MOODS, buildShareLink, guessKind, normalizeUrl, parseShare, validUrl } from "../../lib/templates";

interface Form {
  url: string;
  kind: StreamKind;
  name: string;
  genre: string;
  mood: string;
  city: string;
  country: string;
  tags: string[];
  note: string;
  bitrate: string;
  icon: string;
  logo: string;
}
const empty: Form = { url: "", kind: "http", name: "", genre: "", mood: "", city: "", country: "", tags: [], note: "", bitrate: "128", icon: "", logo: "" };

export function StationForm({
  open, editing, draft, stations, onClose, onScan, onSave,
}: {
  open: boolean;
  editing: Station | null;
  draft: Draft | null;
  stations: Station[];
  onClose: () => void;
  onScan: () => void;
  onSave: (d: Draft & { id?: string }, play: boolean) => void;
}) {
  const [f, setF] = useState<Form>(empty);
  const [probe, setProbe] = useState<{ state: "idle" | "busy" | "ok" | "bad"; ms?: number; msg?: string }>({ state: "idle" });
  const [tag, setTag] = useState("");
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (!open) return;
    const src = editing ?? draft;
    setF(
      src
        ? {
            ...empty,
            ...src,
            bitrate: String(src.bitrate ?? 128),
            tags: src.tags ?? [],
            url: src.url ?? "",
            name: src.name ?? "",
            genre: src.genre ?? "",
            mood: src.mood ?? "",
            city: src.city ?? "",
            note: src.note ?? "",
            icon: src.icon ?? "",
            logo: src.logo ?? "",
            kind: src.kind ?? "http",
          }
        : empty
    );
    setProbe({ state: "idle" });
    setTouched(false);
    setTag("");
  }, [open, editing, draft]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  const normalizedUrl = normalizeUrl(f.url);
  const urlOk = validUrl(f.url);
  const dup = urlOk && stations.some((s) => s.url === normalizedUrl && s.id !== editing?.id);
  // Аудит №52/53: сохранение невозможно при невалидном URL, пустом имени ИЛИ дубликате адреса
  const can = urlOk && f.name.trim().length > 0 && !dup;

  const pasteFromClipboard = async () => {
    try {
      const txt = (await navigator.clipboard.readText()).trim();
      if (!txt) {
        toast("Буфер обмена пуст", "info");
        return;
      }
      const shared = parseShare(txt);
      if (shared && shared.url) {
        setF((prev) => ({
          ...prev,
          url: shared.url ?? prev.url,
          kind: shared.kind ?? guessKind(shared.url ?? ""),
          name: shared.name ?? prev.name,
          genre: shared.genre ?? prev.genre,
          mood: shared.mood ?? prev.mood,
          city: shared.city ?? prev.city,
          tags: shared.tags?.length ? shared.tags : prev.tags,
          note: shared.note ?? prev.note,
          bitrate: shared.bitrate ? String(shared.bitrate) : prev.bitrate,
          icon: shared.icon ?? prev.icon,
        }));
        setProbe({ state: "idle" });
        toast("Данные вставлены из буфера", "ok");
      } else {
        set("url", txt);
        set("kind", guessKind(normalizeUrl(txt)));
        setProbe({ state: "idle" });
      }
    } catch {
      toast("Браузер не дал доступ к буферу — нажмите Ctrl+V в поле", "info");
    }
  };

  const test = async () => {
    if (!urlOk) return;
    setProbe({ state: "busy" });
    const res = await probeStream(normalizedUrl, f.kind, 9000);
    setProbe({ state: res.ok ? "ok" : "bad", ms: res.ms, msg: res.message });
  };

  const addTag = () => {
    const t = tag.trim().replace(/^#/, "");
    if (t && !f.tags.includes(t)) set("tags", [...f.tags, t]);
    setTag("");
  };

  const submit = (play: boolean) => {
    setTouched(true);
    if (!urlOk || dup) return;
    let finalName = f.name.trim();
    if (!finalName) {
      try {
        finalName = new URL(normalizedUrl).hostname;
      } catch {
        return;
      }
    }
    onSave({ id: editing?.id, ...f, url: normalizedUrl, name: finalName, bitrate: Number(f.bitrate) || 128 }, play);
  };

  const sec = (n: string, t: string) => (
    <div className="mb-3 flex items-center gap-3">
      <span className="font-display text-sm font-bold text-accent">{n}</span>
      <span className="eyebrow">{t}</span>
      <i className="h-px flex-1 bg-line" />
    </div>
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      mobile="page"
      eyebrow={editing ? "Редактирование" : "Каталог"}
      title={editing ? "Изменить станцию" : "Новая станция"}
      footer={
        <div className="flex items-center justify-end gap-2">
          <button className="btn btn-ghost" onClick={onClose}>Отмена</button>
          <button className={cn("btn", editing ? "btn-tint" : "btn-ghost")} disabled={!can} title={!can ? (dup ? "Такой адрес уже есть в каталоге" : "Заполните адрес потока и название") : undefined} onClick={() => submit(false)}>Сохранить</button>
          {!editing && (
            <button className="btn btn-tint" disabled={!can} title={!can ? (dup ? "Такой адрес уже есть в каталоге" : "Заполните адрес потока и название") : undefined} onClick={() => submit(true)}>
              <Play size={16} fill="currentColor" strokeWidth={0} /> Сохранить и слушать
            </button>
          )}
        </div>
      }
    >
      <div className="grid gap-8 px-5 pb-8 md:px-6 lg:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="space-y-8">
          <section>
            {sec("01", "Адрес потока")}
            <Field
              label="Адрес потока *"
              hint={
                touched && !urlOk ? (
                  <span className="text-bad">Введите корректный http(s)-адрес</span>
                ) : dup ? (
                  <span className="text-warn">Такой адрес уже есть в каталоге</span>
                ) : (
                  "Icecast, Shoutcast, HLS (.m3u8), mp3 или адрес в локальной сети"
                )
              }
            >
              <div className="flex gap-2">
                <div className="relative min-w-0 flex-1">
                  <input
                    className={cn("input pr-11", touched && !urlOk && "!border-bad")}
                    inputMode="url"
                    placeholder="https://stream.example.com/live.mp3"
                    value={f.url}
                    onChange={(e) => {
                      const val = e.target.value;
                      set("url", val);
                      set("kind", guessKind(normalizeUrl(val)));
                      setProbe({ state: "idle" });
                    }}
                  />
                  <button
                    type="button"
                    className="absolute right-1.5 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-ink"
                    aria-label="Вставить"
                    onClick={pasteFromClipboard}
                  >
                    <ClipboardPaste size={16} />
                  </button>
                </div>
                <button type="button" className="btn btn-ghost btn-icon shrink-0" aria-label="Сканировать QR" onClick={onScan}>
                  <ScanLine size={18} />
                </button>
              </div>
            </Field>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <button type="button" className="btn btn-soft btn-sm" disabled={!urlOk || probe.state === "busy"} onClick={test}>
                {probe.state === "busy" ? <Loader2 size={15} className="animate-spin" /> : <Activity size={15} />} Проверить поток
              </button>
              {probe.state === "ok" && (
                <span className="tag tag-ok pop-in !h-7 !px-2.5 !text-xs">
                  <Check size={13} /> Отвечает · {probe.ms} мс
                </span>
              )}
              {probe.state === "bad" && (
                <span className="tag tag-bad pop-in !h-7 !px-2.5 !text-xs">
                  <TriangleAlert size={13} /> {probe.msg || "Не отвечает"}
                </span>
              )}
            </div>
          </section>

          <section>
            {sec("02", "Тип потока")}
            <div className="grid gap-2 sm:grid-cols-2">
              {KIND_INFO.map((k) => (
                <button
                  key={k.id}
                  type="button"
                  onClick={() => set("kind", k.id)}
                  aria-pressed={f.kind === k.id}
                  className={cn("flex items-start gap-3 rounded-2xl border p-3 text-left transition active:scale-[0.98]", f.kind === k.id ? "border-accent bg-tint-soft" : "border-line hover:bg-surface-2")}
                >
                  <span className={cn("mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border-2 transition", f.kind === k.id ? "border-tint bg-tint text-tint-ink" : "border-line")}>
                    {f.kind === k.id && <Check size={11} strokeWidth={3.5} />}
                  </span>
                  <span>
                    <span className="block text-sm font-bold">{k.label}</span>
                    <span className="block text-xs leading-snug text-muted">{k.desc}</span>
                  </span>
                </button>
              ))}
            </div>
          </section>

          <section>
            {sec("03", "Описание")}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Название" className="sm:col-span-2">
                <input className={cn("input", touched && !f.name.trim() && "!border-bad")} placeholder="Например, «Ночной джаз»" value={f.name} onChange={(e) => set("name", e.target.value)} />
              </Field>
              <Field label="Жанр">
                <input className="input" list="genres" placeholder="Выберите или впишите" value={f.genre} onChange={(e) => set("genre", e.target.value)} />
                <datalist id="genres">{GENRES.map((g) => <option key={g} value={g} />)}</datalist>
              </Field>
              <Field label="Настроение">
                <input className="input" list="moods" placeholder="Выберите или впишите" value={f.mood} onChange={(e) => set("mood", e.target.value)} />
                <datalist id="moods">{MOODS.map((g) => <option key={g} value={g} />)}</datalist>
              </Field>
              <Field label="Город / локация">
                <input className="input" placeholder="Москва, Берлин, Дом…" value={f.city} onChange={(e) => set("city", e.target.value)} />
              </Field>
              <Field label="Страна" hint="ISO-код для открытого каталога Radio Browser">
                <input
                  className="input"
                  placeholder="RU, DE, US…"
                  maxLength={2}
                  value={f.country}
                  onChange={(e) => set("country", e.target.value.toUpperCase().replace(/[^A-Z]/g, ""))}
                />
              </Field>
              <Field label="Битрейт, кбит/с">
                <input className="input" inputMode="numeric" value={f.bitrate} onChange={(e) => set("bitrate", e.target.value.replace(/\D/g, ""))} />
              </Field>
              <Field label="Теги" className="sm:col-span-2">
                <div className="input flex !h-auto min-h-11 flex-wrap items-center gap-1.5 !py-1.5">
                  {f.tags.map((t) => (
                    <span key={t} className="tag tag-tint !h-7 gap-1 !text-xs">
                      #{t}
                      <button type="button" aria-label={`Убрать ${t}`} onClick={() => set("tags", f.tags.filter((x) => x !== t))}><X size={12} /></button>
                    </span>
                  ))}
                  <input
                    className="min-w-[6rem] flex-1 bg-transparent py-1 outline-none"
                    placeholder="Добавить тег и Enter"
                    value={tag}
                    onChange={(e) => setTag(e.target.value)}
                    onKeyDown={(e) => (e.key === "Enter" || e.key === ",") && (e.preventDefault(), addTag())}
                    onBlur={addTag}
                  />
                </div>
              </Field>
              <Field label="Заметка" className="sm:col-span-2">
                <textarea className="input" placeholder="Что здесь играет, когда слушать…" value={f.note} onChange={(e) => set("note", e.target.value)} />
              </Field>
            </div>
          </section>
        </div>

        {/* живой предпросмотр */}
        <aside className="lg:sticky lg:top-0 lg:self-start">
          <div className="eyebrow mb-3">Так это будет выглядеть</div>
          <div className="card space-y-4 p-4">
            <div className="mx-auto w-40"><Cover s={{ name: f.name || "Новая станция", logo: f.logo || undefined, icon: f.icon }} size="fill" playing /></div>
            <div className="text-center">
              <div className="truncate font-display text-lg font-bold tracking-tight">{f.name || "Название станции"}</div>
              <div className="truncate text-xs text-muted">{[f.genre, f.city, KIND_LABEL[f.kind]].filter(Boolean).join(" · ") || "Жанр · Город"}</div>
            </div>
            <div>
              <div className="eyebrow mb-2">Значок обложки</div>
              <div className="grid grid-cols-6 gap-1.5">
                <button type="button" title="Автоматически" aria-label="Автоматический значок" onClick={() => set("icon", "")} className={cn("grid aspect-square place-items-center rounded-xl border text-[0.62rem] font-bold transition active:scale-90", !f.icon ? "border-ink bg-tint-soft" : "border-line hover:bg-surface-2")}>Aa</button>
                {Object.entries(GLYPHS).slice(0, 17).map(([k, g]) => (
                  <button key={k} type="button" title={g.label} aria-label={g.label} onClick={() => set("icon", "g:" + k)} className={cn("grid aspect-square place-items-center rounded-xl border transition active:scale-90", f.icon === "g:" + k ? "border-ink bg-tint-soft" : "border-line hover:bg-surface-2")}>
                    <g.icon size={17} />
                  </button>
                ))}
              </div>
            </div>
            <Field label="Логотип (https)" hint="У радио логотип обычно 64–128 px — это нормально: приложение подберёт аккуратную плашку и не станет его растягивать.">
              <input className="input" placeholder="https://…/logo.png" value={f.logo} onChange={(e) => set("logo", e.target.value)} />
            </Field>
          </div>
        </aside>
      </div>
    </Modal>
  );
}

/* ------------------------------- Меню станции ------------------------------- */
export function StationMenu({
  station, inCatalog = true, onClose, onPlay, onEdit, onQr, onAddToPlaylist, onQueue, onAddToCatalog, onStop, onDelete, onFav,
}: {
  station: Station | null;
  inCatalog?: boolean;
  onClose: () => void;
  onPlay: (s: Station) => void;
  onEdit: (s: Station) => void;
  onQr: (s: Station) => void;
  onAddToPlaylist: (s: Station) => void;
  onQueue?: (s: Station, next: boolean) => void;
  onAddToCatalog?: (s: Station) => void;
  onStop?: () => void;
  onDelete: (s: Station) => void;
  onFav: (s: Station) => void;
}) {
  const last = useRef<Station | null>(null);
  if (station) last.current = station;
  const s = station ?? last.current;
  const [confirm, setConfirm] = useState(false);
  const [check, setCheck] = useState<{ state: "idle" | "busy" | "ok" | "bad"; ms?: number; msg?: string }>({ state: "idle" });

  useEffect(() => {
    if (!station) {
      setConfirm(false);
      setCheck({ state: "idle" });
    }
  }, [station]);

  const run = (fn: () => void) => () => {
    onClose();
    setTimeout(fn, 120);
  };

  const shareLink = async (st: Station) => {
    const link = buildShareLink(st);
    if (navigator.share) {
      try {
        await navigator.share({ title: `Радио «${st.name}»`, text: `Добавь станцию «${st.name}» в Pocket Radio`, url: link });
        return;
      } catch (e) {
        if ((e as Error).name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(link);
      toast("Ссылка на станцию скопирована", "ok");
    } catch {
      toast("Не удалось скопировать ссылку", "error");
    }
  };

  const copyStream = async (st: Station) => {
    try {
      await navigator.clipboard.writeText(st.url);
      toast("Адрес потока скопирован", "ok");
    } catch {
      toast("Не удалось скопировать адрес", "error");
    }
  };

  const checkStream = async (st: Station) => {
    setCheck({ state: "busy" });
    const res = await probeStream(st.url, st.kind, 9000);
    setCheck({ state: res.ok ? "ok" : "bad", ms: res.ms, msg: res.message });
    try {
      await db.stations.update(st.id, { health: { ok: res.ok, ts: Date.now(), ms: res.ms, msg: res.ok ? undefined : res.message } });
    } catch {
      /* станция могла быть предпросмотром */
    }
  };

  const Row = ({ icon: I, label, onClick, danger, aside }: { icon: typeof Play; label: string; onClick: () => void; danger?: boolean; aside?: React.ReactNode }) => (
    <button type="button" onClick={onClick} className={cn("flex w-full items-center gap-3.5 rounded-2xl px-3 py-3 text-left text-[0.95rem] font-semibold transition active:scale-[0.98]", danger ? "text-bad hover:bg-bad/10" : "hover:bg-surface-2")}>
      <span className={cn("grid h-10 w-10 place-items-center rounded-xl", danger ? "bg-bad/10" : "bg-surface-2")}><I size={18} /></span>
      <span className="flex-1">{label}</span>
      {aside}
    </button>
  );

  const isAmbient = !!s?.id.startsWith("ambient:");
  const isLocalFile = !!s && (s.url.startsWith("file://") || s.url.startsWith("https://local.pocket-radio.invalid/") || s.url.startsWith("blob:"));

  return (
    <Modal open={!!station} onClose={onClose} size="sm" title={s?.name} eyebrow={s ? [s.genre, s.city].filter(Boolean).join(" · ") || undefined : undefined}>
      {s && (
        <div className="p-3 pb-6">
          {confirm ? (
            <div className="space-y-4 p-3" style={{ animation: "pop-in .35s var(--spring) both" }}>
              <div className="flex items-center gap-3">
                <Cover s={s} size={56} radius={26} />
                <div>
                  <div className="font-display text-lg font-bold tracking-tight">Удалить навсегда?</div>
                  <div className="text-sm text-muted">«{s.name}» исчезнет из каталога и плейлистов.</div>
                </div>
              </div>
              <div className="flex gap-2">
                <button type="button" className="btn btn-ghost flex-1" onClick={() => setConfirm(false)}>Отмена</button>
                <button type="button" className="btn btn-danger-solid flex-1" onClick={run(() => onDelete(s))}>Удалить</button>
              </div>
            </div>
          ) : isAmbient ? (
            <>
              <div className="px-3 py-2 text-sm leading-relaxed text-muted">
                Генеративная фоновая сцена синтезируется прямо в браузере без интернета.
              </div>
              {onStop && <Row icon={Square} danger label="Остановить фоновую сцену" onClick={run(onStop)} />}
            </>
          ) : (
            <>
              <Row icon={Play} label="Слушать" onClick={run(() => onPlay(s))} />
              {onQueue && (
                <>
                  <Row icon={ListPlus} label="Включить следующим" onClick={run(() => onQueue(s, true))} />
                  <Row icon={ListPlus} label="В конец очереди" onClick={run(() => onQueue(s, false))} />
                </>
              )}
              <Row icon={Heart} label={s.favorite ? "Убрать из избранного" : "В избранное"} onClick={run(() => onFav(s))} />
              {inCatalog ? (
                <Row icon={Pencil} label="Редактировать" onClick={run(() => onEdit(s))} />
              ) : (
                onAddToCatalog && !isLocalFile && <Row icon={Plus} label="Добавить в каталог" onClick={run(() => onAddToCatalog(s))} />
              )}
              <Row icon={ListPlus} label="Добавить в плейлист" onClick={run(() => onAddToPlaylist(s))} />
              {!isLocalFile && (
                <>
                  <Row icon={Share2} label="Поделиться ссылкой" onClick={run(() => void shareLink(s))} />
                  <Row icon={QrCode} label="Показать QR-код" onClick={run(() => onQr(s))} />
                  <Row icon={Copy} label="Копировать адрес потока" onClick={run(() => void copyStream(s))} />
                  <Row
                    icon={check.state === "busy" ? Loader2 : check.state === "ok" ? Check : check.state === "bad" ? TriangleAlert : ExternalLink}
                    label="Проверить, отвечает ли поток"
                    onClick={() => void checkStream(s)}
                    aside={
                      check.state === "ok" ? (
                        <span className="tag tag-ok">{check.ms} мс</span>
                      ) : check.state === "bad" ? (
                        <span className="tag tag-bad">Сбой</span>
                      ) : check.state === "busy" ? (
                        <span className="text-xs text-muted">Проверяем…</span>
                      ) : undefined
                    }
                  />
                </>
              )}
              {inCatalog && <Row icon={Trash2} danger label="Удалить" onClick={() => setConfirm(true)} />}
            </>
          )}
        </div>
      )}
    </Modal>
  );
}
