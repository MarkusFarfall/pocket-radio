import { imageFileToDataUrl } from "./images";
import { readTags } from "./id3";
import { enrichLinkedItemMeta, itemStationId, localUrl } from "./playlists";
import { uid } from "./templates";
import { toast } from "./toast";
import type { PlaylistItem } from "./types";
import { putOfflineBlob } from "./offline";
import { fixText } from "./text";

/** Свои песни с устройства: кладём файл во встроенное офлайн-хранилище, чтобы играл без интернета. */

const AUDIO_EXT = /\.(mp3|m4a|aac|ogg|oga|opus|flac|wav|weba)$/i;
const MIME: Record<string, string> = {
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/ogg",
  flac: "audio/flac",
  wav: "audio/wav",
  weba: "audio/webm",
};

export const isAudioFile = (f: File) => f.type.startsWith("audio/") || AUDIO_EXT.test(f.name);

function audioDuration(file: File): Promise<number | undefined> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const a = new Audio();
    a.preload = "metadata";
    let timer = 0;
    const done = (v?: number) => {
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      a.removeAttribute("src");
      resolve(v);
    };
    timer = window.setTimeout(() => done(), 6000);
    a.onloadedmetadata = () => done(isFinite(a.duration) ? Math.round(a.duration) : undefined);
    a.onerror = () => done();
    a.src = url;
  });
}

const nameToTitle = (name: string) =>
  name
    .replace(/\.[a-z0-9]{2,4}$/i, "")
    .replace(/^\s*\d{1,3}\s*[-._)]\s*/, "")
    .replace(/_/g, " ")
    .trim();

const normMatch = (s?: string | null) =>
  fixText(s ?? "")
    .normalize("NFKD")
    .toLocaleLowerCase("ru")
    .replace(/ё/g, "е")
    .replace(/\p{M}/gu, "")
    .replace(/\.[a-z0-9]{2,4}$/i, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

async function saveBlobForLocalItem(item: Pick<PlaylistItem, "id" | "url">, file: File) {
  const [tags, duration] = await Promise.all([readTags(file), audioDuration(file)]);
  let logo: string | undefined;
  if (tags.picture) {
    try {
      logo = await imageFileToDataUrl(new File([tags.picture], "cover", { type: tags.picture.type }));
    } catch {
      /* Повреждённая встроенная картинка не должна мешать импорту звука */
    }
  }
  const ext = (file.name.split(".").pop() ?? "").toLowerCase();
  const mime = file.type || MIME[ext] || "audio/mpeg";
  await putOfflineBlob(itemStationId(item.id), item.url || localUrl(item.id), file, mime, file.size);
  await enrichLinkedItemMeta(item.id, {
    duration,
    logo,
    subtitle: tags.artist || tags.album,
    album: tags.album,
  });
  return { size: file.size, tags, duration, logo };
}

/** Привязывает один выбранный аудиофайл с текущего устройства к уже существующему треку плейлиста. */
export async function relinkLocalFile(item: PlaylistItem, file: File): Promise<boolean> {
  if (typeof caches === "undefined") {
    toast("Этот браузер не поддерживает офлайн-хранилище", "error");
    return false;
  }
  if (!isAudioFile(file)) {
    toast("Выберите аудиофайл (mp3, m4a, ogg, flac, wav)", "error");
    return false;
  }
  try {
    await navigator.storage?.persist?.();
  } catch {
    /* необязательно */
  }
  try {
    await saveBlobForLocalItem(item, file);
    return true;
  } catch (e) {
    if ((e as Error).name === "QuotaExceededError") {
      toast("Не хватило места в памяти браузера для сохранения файла", "error");
    } else {
      toast("Не удалось сохранить файл в локальную память", "error");
    }
    return false;
  }
}

/**
 * Умная пакетная привязка: сопоставляет выбранные пользователем файлы с треками,
 * ожидающими привязки с другого устройства (по тегам ID3, имени файла и длительности).
 */
export async function relinkLocalFilesBatch(
  missingItems: PlaylistItem[],
  files: File[]
): Promise<{ linked: number; unmatched: number }> {
  if (typeof caches === "undefined") {
    toast("Этот браузер не поддерживает офлайн-хранилище", "error");
    return { linked: 0, unmatched: files.length };
  }
  const audio = files.filter(isAudioFile);
  if (!audio.length) {
    toast("Это не аудиофайлы: подходят mp3, m4a, ogg, flac, wav", "error");
    return { linked: 0, unmatched: files.length };
  }
  try {
    await navigator.storage?.persist?.();
  } catch {
    /* необязательно */
  }

  // Частный случай: ровно 1 непривязанный трек и ровно 1 выбранный файл — связываем напрямую.
  if (missingItems.length === 1 && audio.length === 1) {
    const ok = await relinkLocalFile(missingItems[0], audio[0]);
    return { linked: ok ? 1 : 0, unmatched: ok ? 0 : 1 };
  }

  // Читаем теги/длительность всех выбранных файлов для точного сопоставления
  const parsed = await Promise.all(
    audio.map(async (file) => {
      const [tags, duration] = await Promise.all([readTags(file), audioDuration(file)]);
      return {
        file,
        tags,
        duration,
        stemNorm: normMatch(nameToTitle(file.name)),
        rawNorm: normMatch(file.name),
        tagTitleNorm: normMatch(tags.title),
        tagArtistNorm: normMatch(tags.artist || tags.album),
      };
    })
  );

  const remainingItems = new Map(missingItems.map((it) => [it.id, it]));
  let linked = 0;
  let unmatched = 0;

  for (const cand of parsed) {
    let bestItem: PlaylistItem | null = null;
    let bestScore = 0;

    for (const item of remainingItems.values()) {
      const itemTitle = normMatch(item.title);
      const itemSub = normMatch(item.subtitle || item.album);
      let score = 0;

      if (cand.tagTitleNorm && itemTitle && cand.tagTitleNorm === itemTitle) score += 100;
      else if (cand.stemNorm && itemTitle && cand.stemNorm === itemTitle) score += 92;
      else if (cand.rawNorm && itemTitle && cand.rawNorm === itemTitle) score += 88;
      else if (
        itemTitle.length >= 4 &&
        ((cand.tagTitleNorm && (cand.tagTitleNorm.includes(itemTitle) || itemTitle.includes(cand.tagTitleNorm))) ||
          (cand.stemNorm && (cand.stemNorm.includes(itemTitle) || itemTitle.includes(cand.stemNorm))))
      ) {
        score += 55;
      }

      if (score > 0 && itemSub && cand.tagArtistNorm) {
        if (cand.tagArtistNorm === itemSub) score += 30;
        else if (cand.tagArtistNorm.includes(itemSub) || itemSub.includes(cand.tagArtistNorm)) score += 15;
      }

      if (item.duration && cand.duration) {
        const diff = Math.abs(item.duration - cand.duration);
        if (diff <= 2) score += score > 0 ? 25 : 40;
        else if (diff > 12 && score < 90) score -= 25;
      }

      if (score > bestScore) {
        bestScore = score;
        bestItem = item;
      }
    }

    if (bestItem && bestScore >= 50) {
      try {
        let logo: string | undefined;
        if (cand.tags.picture) {
          try {
            logo = await imageFileToDataUrl(new File([cand.tags.picture], "cover", { type: cand.tags.picture.type }));
          } catch {
            /* ignore */
          }
        }
        const ext = (cand.file.name.split(".").pop() ?? "").toLowerCase();
        const mime = cand.file.type || MIME[ext] || "audio/mpeg";
        await putOfflineBlob(
          itemStationId(bestItem.id),
          bestItem.url || localUrl(bestItem.id),
          cand.file,
          mime,
          cand.file.size
        );
        await enrichLinkedItemMeta(bestItem.id, {
          duration: cand.duration,
          logo,
          subtitle: cand.tags.artist || cand.tags.album,
          album: cand.tags.album,
        });
        remainingItems.delete(bestItem.id);
        linked++;
      } catch (e) {
        unmatched++;
        if ((e as Error).name === "QuotaExceededError") {
          toast("Не хватило места на устройстве. Часть файлов не привязана", "error");
          break;
        }
      }
    } else {
      unmatched++;
    }
  }

  return { linked, unmatched };
}

/** Добавляет файлы в офлайн-хранилище и возвращает готовые треки (в плейлист их кладёт вызывающий). */
export async function addLocalFiles(files: File[]): Promise<{ items: PlaylistItem[]; skipped: number }> {
  if (typeof caches === "undefined") {
    toast("Этот браузер не поддерживает офлайн-хранилище", "error");
    return { items: [], skipped: files.length };
  }
  const audio = files.filter(isAudioFile);
  const items: PlaylistItem[] = [];
  let skipped = files.length - audio.length;
  try {
    await navigator.storage?.persist?.();
  } catch {
    /* необязательно */
  }
  for (const file of audio) {
    try {
      const id = `lf-${uid()}`;
      const [tags, duration] = await Promise.all([readTags(file), audioDuration(file)]);
      let logo: string | undefined;
      if (tags.picture) {
        try {
          logo = await imageFileToDataUrl(new File([tags.picture], "cover", { type: tags.picture.type }));
        } catch {
          /* A corrupt picture must not prevent importing playable audio. */
        }
      }
      const ext = (file.name.split(".").pop() ?? "").toLowerCase();
      await putOfflineBlob(itemStationId(id), localUrl(id), file, file.type || MIME[ext] || "audio/mpeg", file.size);
      items.push({
        id,
        title: fixText(tags.title || nameToTitle(file.name)) || "Без названия",
        subtitle: fixText(tags.artist || tags.album) || undefined,
        url: localUrl(id),
        kind: "vod",
        genre: "Музыка",
        album: tags.album,
        logo,
        duration,
        local: true,
        addedAt: Date.now(),
      });
    } catch (e) {
      skipped++;
      if ((e as Error).name === "QuotaExceededError") {
        toast("Не хватило места на устройстве. Часть файлов не добавлена", "error");
        break;
      }
    }
  }
  if (skipped && audio.length === 0) toast("Это не аудиофайлы: подходят mp3, m4a, ogg, flac, wav", "error");
  return { items, skipped };
}
