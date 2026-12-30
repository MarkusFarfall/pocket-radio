import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { Camera, Copy, Download, Image as ImageIcon, Share2, Zap } from "lucide-react";
import type { Playlist, Station } from "../types";
import { Cover } from "../ui/Cover";
import { Modal, toast } from "../ui/Modal";
import { PlCover } from "../ui/Playlist";
import { buildPlaylistShareLink, buildShareLink } from "../../lib/templates";
import { hueOf, plural } from "../util";

export function stationShareLink(s: Station): string {
  return buildShareLink({
    name: s.name,
    url: s.url,
    kind: s.kind,
    genre: s.genre,
    mood: s.mood,
    city: s.city,
    tags: s.tags,
    icon: s.icon,
    note: s.note,
    bitrate: s.bitrate,
  });
}

export function QrShowModal({ station, onClose }: { station: Station | null; onClose: () => void }) {
  const last = useRef<Station | null>(null);
  if (station) last.current = station;
  const s = station ?? last.current;
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const [tooLong, setTooLong] = useState(false);
  const link = s ? stationShareLink(s) : "";

  useEffect(() => {
    if (!station || !link) return;
    let cancelled = false;
    QRCode.toDataURL(link, {
      width: 232,
      margin: 2,
      errorCorrectionLevel: "L",
      color: { dark: "#15140e", light: "#ffffff" },
    })
      .then((url) => {
        if (cancelled) return;
        setQrUrl(url);
        setTooLong(false);
      })
      .catch(() => {
        if (cancelled) return;
        setQrUrl(null);
        setTooLong(true);
      });
    return () => {
      cancelled = true;
    };
  }, [station, link]);

  const copyLink = async () => {
    if (!s) return;
    try {
      await navigator.clipboard.writeText(link);
      toast("Ссылка скопирована", "ok");
    } catch {
      toast("Не удалось скопировать ссылку", "error");
    }
  };

  const savePng = () => {
    if (!s || !qrUrl || tooLong) {
      void copyLink();
      return;
    }
    try {
      const a = document.createElement("a");
      a.href = qrUrl;
      a.download = `pocket-radio-${s.name.replace(/[^\p{L}\p{N}_-]+/gu, "-").slice(0, 36) || "station"}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      toast("QR-код сохранён в PNG", "ok");
    } catch {
      toast("Не удалось сохранить PNG", "error");
    }
  };

  const nativeShare = async () => {
    if (!s) return;
    if (navigator.share) {
      try {
        await navigator.share({ title: `Радио «${s.name}»`, text: `Добавь станцию «${s.name}» в Pocket Radio`, url: link });
        return;
      } catch (e) {
        if ((e as Error).name === "AbortError") return;
      }
    }
    await copyLink();
  };

  return (
    <Modal
      open={!!station}
      onClose={onClose}
      size="sm"
      title="QR-код станции"
      eyebrow={s?.name}
      footer={
        <div className="flex gap-2">
          <button type="button" className="btn btn-ghost flex-1" onClick={() => void nativeShare()}>
            {typeof navigator !== "undefined" && "share" in navigator ? <Share2 size={16} /> : <Copy size={16} />} Ссылка
          </button>
          <button type="button" className="btn btn-tint flex-1" onClick={savePng}>
            <Download size={16} /> Сохранить
          </button>
        </div>
      }
    >
      {s && (
        <div className="flex flex-col items-center gap-4 px-5 pb-5">
          <div className="hero relative w-full rounded-[28px] p-5" style={{ ["--h" as string]: hueOf(s.name) }}>
            <div className="mx-auto w-fit rounded-3xl bg-white p-3 shadow-xl" style={{ animation: "pop-in .6s var(--spring) both" }}>
              {tooLong ? (
                <div className="flex h-[232px] w-[232px] items-center justify-center p-5 text-center text-xs font-medium text-neutral-700">
                  Слишком длинные данные для QR-кода — отправьте станцию обычной ссылкой.
                </div>
              ) : qrUrl ? (
                <img src={qrUrl} alt={`QR-код ${s.name}`} width={232} height={232} className="h-[232px] w-[232px] rounded-2xl" />
              ) : (
                <div className="h-[232px] w-[232px] rounded-2xl bg-neutral-100" />
              )}
            </div>
            <div className="mt-4 flex items-center justify-center gap-3">
              <Cover s={s} size={40} radius={28} />
              <div className="min-w-0">
                <div className="truncate text-sm font-bold">{s.name}</div>
                <div className="truncate text-xs opacity-65">{[s.genre, s.city].filter(Boolean).join(" · ") || s.url}</div>
              </div>
            </div>
          </div>
          <p className="text-center text-xs leading-relaxed text-muted">На другом устройстве: Каталог → «+» → «Сканировать QR».</p>
        </div>
      )}
    </Modal>
  );
}

export function PlaylistQrModal({ playlist, onClose }: { playlist: Playlist | null; onClose: () => void }) {
  const last = useRef<Playlist | null>(null);
  if (playlist) last.current = playlist;
  const pl = playlist ?? last.current;
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const [tooLong, setTooLong] = useState(false);
  const share = pl ? buildPlaylistShareLink(pl) : null;
  const link = share?.url ?? "";

  useEffect(() => {
    if (!playlist || !link) return;
    let cancelled = false;
    QRCode.toDataURL(link, {
      width: 232,
      margin: 2,
      errorCorrectionLevel: "L",
      color: { dark: "#15140e", light: "#ffffff" },
    })
      .then((url) => {
        if (cancelled) return;
        setQrUrl(url);
        setTooLong(false);
      })
      .catch(() => {
        if (cancelled) return;
        setQrUrl(null);
        setTooLong(true);
      });
    return () => {
      cancelled = true;
    };
  }, [playlist, link]);

  const copyLink = async () => {
    if (!pl || !link) return;
    try {
      await navigator.clipboard.writeText(link);
      toast("Ссылка на плейлист скопирована", "ok");
    } catch {
      toast("Не удалось скопировать ссылку", "error");
    }
  };

  const savePng = () => {
    if (!pl || !qrUrl || tooLong) {
      void copyLink();
      return;
    }
    try {
      const a = document.createElement("a");
      a.href = qrUrl;
      a.download = `pocket-radio-pl-${pl.name.replace(/[^\p{L}\p{N}_-]+/gu, "-").slice(0, 36) || "playlist"}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      toast("QR-код сохранён в PNG", "ok");
    } catch {
      toast("Не удалось сохранить PNG", "error");
    }
  };

  const nativeShare = async () => {
    if (!pl || !link) return;
    if (navigator.share) {
      try {
        await navigator.share({ title: `Плейлист «${pl.name}»`, text: `Открой плейлист «${pl.name}» в Pocket Radio`, url: link });
        return;
      } catch (e) {
        if ((e as Error).name === "AbortError") return;
      }
    }
    await copyLink();
  };

  return (
    <Modal
      open={!!playlist}
      onClose={onClose}
      size="sm"
      title="Поделиться плейлистом"
      eyebrow={pl?.name}
      footer={
        <div className="flex gap-2">
          <button type="button" className="btn btn-ghost flex-1" onClick={() => void nativeShare()}>
            {typeof navigator !== "undefined" && "share" in navigator ? <Share2 size={16} /> : <Copy size={16} />} Ссылка
          </button>
          <button type="button" className="btn btn-tint flex-1" onClick={savePng}>
            <Download size={16} /> Сохранить
          </button>
        </div>
      }
    >
      {pl && share && (
        <div className="flex flex-col items-center gap-4 px-5 pb-5">
          <div className="hero relative w-full rounded-[28px] p-5" style={{ ["--h" as string]: hueOf(pl.name) }}>
            <div className="mx-auto w-fit rounded-3xl bg-white p-3 shadow-xl" style={{ animation: "pop-in .4s var(--spring) both" }}>
              {tooLong ? (
                <div className="flex h-[232px] w-[232px] items-center justify-center p-5 text-center text-xs font-medium text-neutral-700">
                  Плейлист слишком большой для QR-кода — отправьте обычной ссылкой.
                </div>
              ) : qrUrl ? (
                <img src={qrUrl} alt={`QR-код ${pl.name}`} width={232} height={232} className="h-[232px] w-[232px] rounded-2xl" />
              ) : (
                <div className="h-[232px] w-[232px] rounded-2xl bg-neutral-100" />
              )}
            </div>
            <div className="mt-4 flex items-center justify-center gap-3">
              <PlCover pl={pl} size={40} />
              <div className="min-w-0">
                <div className="truncate text-sm font-bold">{pl.name}</div>
                <div className="truncate text-xs opacity-65">
                  {pl.items.length} {plural(pl.items.length, "трек", "трека", "треков")}
                </div>
              </div>
            </div>
          </div>
          <p className="text-center text-xs leading-relaxed text-muted">
            {share.portable
              ? share.truncated
                ? "Ссылка откроет плейлист на ваших устройствах; в QR поместилась только часть треков."
                : share.skippedLocal > 0
                  ? `Внешние треки передадутся по ссылке; локальные файлы (${share.skippedLocal}) остаются только на этом устройстве.`
                  : "Ссылка и QR работают и для перезагрузки, и для передачи плейлиста на другое устройство."
              : "Ссылка откроет этот плейлист на ваших синхронизированных устройствах (локальные файлы нельзя передать по ссылке)."}
          </p>
        </div>
      )}
    </Modal>
  );
}

interface Detector {
  detect(src: CanvasImageSource): Promise<{ rawValue: string }[]>;
}
type DetectorCtor = new (o: { formats: string[] }) => Detector;

export function QrScanModal({ open, onClose, onResult }: { open: boolean; onClose: () => void; onResult: (text: string) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [manual, setManual] = useState("");
  const [torch, setTorch] = useState(false);
  const Ctor = typeof window !== "undefined" ? (window as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector : undefined;

  useEffect(() => {
    if (!open) return;
    setErr(null);
    setTorch(false);
    setManual("");
    if (!Ctor) {
      setErr("Ваш браузер не поддерживает встроенный сканер QR — выберите фото или вставьте ссылку на станцию ниже.");
      return;
    }
    let stop = false;
    let raf = 0;
    (async () => {
      try {
        const det = new Ctor({ formats: ["qr_code"] });
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        if (stop) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const v = videoRef.current;
        if (!v) return;
        v.srcObject = stream;
        await v.play();
        const tick = async () => {
          if (stop) return;
          try {
            const r = await det.detect(v);
            if (r.length && r[0].rawValue) {
              onResult(r[0].rawValue);
              return;
            }
          } catch {
            /* кадр ещё не готов */
          }
          raf = requestAnimationFrame(tick);
        };
        tick();
      } catch {
        setErr("Нет доступа к камере. Выберите фото с QR-кодом или вставьте ссылку ниже.");
      }
    })();
    return () => {
      stop = true;
      cancelAnimationFrame(raf);
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, [open, Ctor, onResult]);

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    try {
      const next = !torch;
      await track.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] });
      setTorch(next);
    } catch {
      toast("Фонарик не поддерживается на этом устройстве", "info");
    }
  };

  const fromFile = async (f: File | undefined) => {
    if (!f) return;
    if (!Ctor) {
      toast("Этот браузер не умеет распознавать QR с фото — вставьте ссылку вручную", "error");
      return;
    }
    try {
      const bmp = await createImageBitmap(f);
      const r = await new Ctor({ formats: ["qr_code"] }).detect(bmp);
      if (r.length && r[0].rawValue) onResult(r[0].rawValue);
      else toast("QR-код на фото не найден", "error");
    } catch {
      toast("Не удалось прочитать изображение", "error");
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      mobile="page"
      title="Сканировать QR"
      bodyClassName="flex flex-col"
      footer={
        <div className="flex gap-2">
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.currentTarget.value = "";
              void fromFile(file);
            }}
          />
          <button
            className="btn btn-ghost flex-1"
            disabled={!Ctor}
            title={Ctor ? undefined : "Браузер не умеет распознавать QR с фото — отсканируйте камерой или вставьте ссылку вручную"}
            onClick={() => fileRef.current?.click()}
          >
            <ImageIcon size={16} /> Из фото
          </button>
          {manual.trim() && (
            <button className="btn btn-tint flex-1" onClick={() => onResult(manual.trim())}>
              Применить ссылку
            </button>
          )}
        </div>
      }
    >
      <div className="flex flex-1 flex-col items-center gap-5 px-5 pb-6">
        <div className="relative aspect-[3/4] w-full max-w-sm overflow-hidden rounded-[28px] bg-[#0b0c09]">
          {!err ? (
            <video ref={videoRef} muted playsInline className="h-full w-full object-cover" />
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center text-white/80" style={{ background: "radial-gradient(circle at 30% 20%, #3a4a22, transparent 55%), radial-gradient(circle at 80% 90%, #22343f, transparent 50%)" }}>
              <Camera size={28} className="opacity-80" />
              <p className="text-sm leading-relaxed">{err}</p>
            </div>
          )}
          <div className="pointer-events-none absolute inset-[14%] aspect-square">
            {[
              "left-0 top-0 border-l-4 border-t-4 rounded-tl-3xl",
              "right-0 top-0 border-r-4 border-t-4 rounded-tr-3xl",
              "left-0 bottom-0 border-l-4 border-b-4 rounded-bl-3xl",
              "right-0 bottom-0 border-r-4 border-b-4 rounded-br-3xl",
            ].map((c) => (
              <i key={c} className={`absolute h-10 w-10 border-tint ${c}`} />
            ))}
            {!err && <span className="scanline" />}
          </div>
          {!err && (
            <button
              type="button"
              onClick={() => void toggleTorch()}
              className="absolute bottom-4 right-4 grid h-11 w-11 place-items-center rounded-full bg-white/15 text-white backdrop-blur transition active:scale-90"
              aria-label="Фонарик"
            >
              <Zap size={18} fill={torch ? "currentColor" : "none"} />
            </button>
          )}
        </div>
        <p className="text-center text-sm font-medium text-muted">Наведите камеру на QR станции или вставьте ссылку:</p>
        <input
          className="input w-full max-w-sm font-mono text-xs"
          placeholder="https://…#add=… или прямой адрес потока"
          value={manual}
          onChange={(e) => setManual(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && manual.trim() && onResult(manual.trim())}
        />
      </div>
    </Modal>
  );
}

const KEYS: [string[], string][] = [
  [["Ctrl", "K"], "Быстрый поиск и команды (⌘K на Mac)"],
  [["Пробел"], "Играть / пауза"],
  [["←", "→"], "Предыдущая / следующая станция (в подкасте — перемотка)"],
  [["↑", "↓"], "Громкость"],
  [["M"], "Выключить звук"],
  [["P"], "Показать / скрыть плеер"],
  [["H"], "Режим погружения в плеере (скрыть интерфейс)"],
  [["["], "Скрыть / показать левую панель (также Ctrl + B)"],
  [["Alt", "←"], "Назад по разделам (Alt + → — вперёд)"],
  [["F"], "Избранное (в полноэкранном плеере — на весь экран)"],
  [["A"], "Добавить станцию"],
  [["1", "…", "7"], "Переключить раздел"],
  [["?"], "Эта справка"],
];

export function ShortcutsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Modal open={open} onClose={onClose} title="Горячие клавиши" eyebrow="Для компьютера" size="sm">
      <ul className="divide-y divide-line px-5 py-1">
        {KEYS.map(([keys, label], i) => (
          <li key={label} className="flex items-center justify-between gap-4 py-3 text-sm" style={{ animation: `rise .5s var(--ease) ${i * 30}ms both` }}>
            <span>{label}</span>
            <span className="flex shrink-0 gap-1">
              {keys.map((k, j) => (k === "…" ? <span key={j} className="text-muted">…</span> : <kbd key={j} className="kbd">{k}</kbd>))}
            </span>
          </li>
        ))}
      </ul>
      <p className="px-5 pb-6 pt-2 text-xs leading-relaxed text-muted">С экрана блокировки и из шторки уведомлений работают кнопки play/pause и переключение станций.</p>
    </Modal>
  );
}
