import { connectivity } from "../connectivity";
import { toast } from "../toast";
import type { Station } from "../types";
import type { PlayerQueue } from "./queue";
import type { PlaybackTimers } from "./recovery";
import type { PlayerSourceContext, Status } from "./types";

export interface AutoSkipHost {
  timers: PlaybackTimers;
  queueStore: PlayerQueue;
  getState: () => {
    status: Status;
    station: Station | null;
    queue: string[];
    fromCache: boolean;
    noAutoSkip: boolean;
    fallback: unknown;
    sourcePlaylistId: string | null;
    sourceContext: PlayerSourceContext | null;
  };
  wantsPlayback: () => boolean;
  hasNext: () => boolean;
  isDialogOpen: () => boolean;
  markAnnounceOnPlay: () => void;
  getSurpriseRefill: () => ((excludeId?: string, excludeUrl?: string) => Promise<{ pick: Station; queue: string[] }>) | null;
  playNext: (
    station: Station,
    queue: string[],
    opts: { sourcePlaylistId?: string | null; sourceContext?: PlayerSourceContext | null; autoSkipped: true }
  ) => void;
}

/** Планирует автопереключение при сбое трека плейлиста или случайного эфира («Сюрприз»). */
export function scheduleAutoSkip(failedSt: Station, host: AutoSkipHost): void {
  const st = host.getState();
  const failedId = failedSt.id;
  host.timers.failedIds.add(failedId);
  if (failedId.startsWith("audius:")) {
    import("../audius").then((m) => m.markAudiusTrackDead(failedId)).catch(() => undefined);
  }

  const isPlaylistTrack = failedId.startsWith("pli:");
  const isSurprise = st.sourceContext?.kind === "surprise";
  const isLocalTrack = isPlaylistTrack && (st.fromCache || failedSt.url.startsWith("blob:"));
  if (!isPlaylistTrack && !isSurprise) return;
  if (st.noAutoSkip) return;
  if (!isLocalTrack && host.isDialogOpen()) return;

  const maxSkips = isSurprise ? 10 : 3;
  const lookupNext = () => {
    const cur = host.getState();
    return isPlaylistTrack
      ? host.hasNext()
        ? host.queueStore.nextUntriedInQueue(cur.queue, failedId, host.timers.failedIds)
        : undefined
      : host.queueStore.nextUntriedInQueue(cur.queue, failedId, host.timers.failedIds);
  };
  const nextCandidate = lookupNext();
  const surpriseRefill = host.getSurpriseRefill();
  const canRefillSurprise = !nextCandidate && isSurprise && !!surpriseRefill;

  if ((nextCandidate || canRefillSurprise) && host.timers.skipStreak < maxSkips) {
    const alive = () => {
      const cur = host.getState();
      return cur.status === "error" && !cur.fallback && cur.station?.id === failedId && host.wantsPlayback();
    };
    const delay = isSurprise ? 150 : 600;
    host.timers.autoSkipTimer = window.setTimeout(() => {
      host.timers.autoSkipTimer = null;
      if (!alive()) return;
      void (isLocalTrack ? Promise.resolve(true) : connectivity.probe()).then(async (online) => {
        if (!online || !alive()) return;
        const cur = host.getState();
        const next = lookupNext();
        if (next) {
          host.timers.skipStreak++;
          host.markAnnounceOnPlay();
          toast(
            isPlaylistTrack
              ? "Трек недоступен — включаем следующий"
              : `«${failedSt.name}» не отвечает — включаем следующую…`,
            "info",
            undefined,
            "player-skip"
          );
          host.playNext(next, cur.queue, {
            sourcePlaylistId: cur.sourcePlaylistId,
            sourceContext: cur.sourceContext,
            autoSkipped: true,
          });
        } else if (canRefillSurprise && surpriseRefill) {
          try {
            const { pick, queue } = await surpriseRefill(failedId, failedSt.url);
            if (!alive()) return;
            host.timers.skipStreak++;
            host.markAnnounceOnPlay();
            toast(`«${failedSt.name}» не отвечает — ищем другую станцию…`, "info", undefined, "player-skip");
            host.playNext(pick, queue, {
              sourceContext: host.getState().sourceContext,
              autoSkipped: true,
            });
          } catch {
            /* если каталог не дал новых кандидатов — оставляем честный статус ошибки */
          }
        }
      });
    }, delay);
  } else if (
    (nextCandidate || isPlaylistTrack || (isSurprise && host.timers.skipStreak > 0)) &&
    host.timers.skipStreak >= maxSkips
  ) {
    toast(
      isPlaylistTrack
        ? "Следующие треки в очереди тоже не отвечают — очередь остановлена"
        : "Несколько станций подряд не ответили — перебор остановлен",
      "info",
      undefined,
      "player-skip"
    );
  }
}
