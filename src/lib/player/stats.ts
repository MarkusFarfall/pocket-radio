import { db, setSettingsBulk } from "../db";
import type { Session, Station } from "../types";
import { markSyncKey } from "../syncBus";
import { eventDocKey, eventFingerprint, sessionDocKey, stationDocKey } from "../syncKeys";
import { uid } from "../templates";

interface Track {
  syncId: string;
  stationId: string;
  stationSyncId: string;
  stationName: string;
  stationLogo?: string;
  genre: string;
  mood: string;
  city: string;
  bitrate: number;
  offline: boolean;
  kind: Station["kind"];
  startedAt: number;
  accMs: number;
  since: number | null;
  savedMs: number;
  id?: number;
}

/**
 * Учёт прослушанного: сессии (db.sessions), суммарные секунды станций (db.stations.totalSeconds),
 * события ошибок/буфера (db.events) и счётчик запусков (recordPlay).
 * Вынесено из движка (P5): вся запись в IndexedDB идёт здесь, движок знает только этот класс.
 */
export class PlayStats {
  private track: Track | null = null;
  private chain: Promise<unknown> = Promise.resolve();

  /** Начать/продолжить сессию для станции. Вызывается, когда звук реально пошёл. */
  start(st: Station, offline: boolean) {
    if (!this.track || this.track.stationId !== st.id) {
      this.track = {
        syncId: uid(),
        stationId: st.id,
        stationSyncId: st.syncId ?? st.id,
        stationName: st.name,
        stationLogo: st.logo,
        genre: st.genre,
        mood: st.mood,
        city: st.city,
        bitrate: st.bitrate,
        offline,
        kind: st.kind,
        startedAt: Date.now(),
        accMs: 0,
        since: null,
        savedMs: 0,
      };
    }
    if (this.track.since === null) this.track.since = Date.now();
  }

  /** Поставить отсчёт на паузу (звук остановлен/буферизуется). */
  pause() {
    const t = this.track;
    if (t && t.since !== null) {
      t.accMs += Date.now() - t.since;
      t.since = null;
    }
  }

  /** Дописать сессию в IndexedDB; final — закрыть текущий трек (смена станции/остановка). */
  flush(final: boolean): Promise<unknown> {
    const t = this.track;
    if (!t) return this.chain;
    const now = Date.now();
    const total = t.accMs + (t.since !== null ? now - t.since : 0);
    if (final) this.track = null;
    this.chain = this.chain.then(async () => {
      if (total < 3000) return;
      const delta = total - t.savedMs;
      if (delta <= 0 && t.id !== undefined) return;
      t.savedMs = total;
      const rec: Session = {
        syncId: t.syncId,
        stationId: t.stationId,
        stationName: t.stationName,
        stationLogo: t.stationLogo,
        genre: t.genre,
        mood: t.mood,
        city: t.city,
        bitrate: t.bitrate,
        offline: t.offline,
        kind: t.kind,
        startedAt: t.startedAt,
        endedAt: now,
        seconds: Math.round(total / 1000),
      };
      try {
        if (t.id === undefined) t.id = await db.sessions.add(rec);
        else await db.sessions.update(t.id, { endedAt: rec.endedAt, seconds: rec.seconds });
        markSyncKey(sessionDocKey(t.syncId));
        const updated =
          delta > 0
            ? await db.stations.where("id").equals(t.stationId).modify((s) => {
                s.totalSeconds = (s.totalSeconds || 0) + delta / 1000;
              })
            : 0;
        // Треки плейлистов и временные превью из «Обзора» не станции каталога.
        if (updated > 0 && !t.stationId.startsWith("pli:")) markSyncKey(stationDocKey(t.stationSyncId || t.stationId));
      } catch {
        /* БД недоступна */
      }
    });
    return this.chain;
  }

  /** Закрыть трек: остановить отсчёт и дописать сессию. */
  async close() {
    this.pause();
    await this.flush(true);
  }

  logEvent(st: Station | null, type: "error" | "buffer", message?: string, ms?: number) {
    if (!st) return;
    const ts = Date.now();
    const key = eventDocKey(eventFingerprint({ stationId: st.id, type, ts, ms, message }));
    // Сигнал — после записи: иначе синк успевает собрать документ до неё, не находит
    // событие и принимает его за удаление (шлёт надгробие на только что созданное).
    void db.events
      .add({ stationId: st.id, stationName: st.name, type, ts, message, ms })
      .then(() => markSyncKey(key))
      .catch(() => undefined);
  }

  recordPlay(station: Station) {
    const now = Date.now();
    if (!station.id.startsWith("ambient:")) {
      const snap = { ...station, lastPlayedAt: now };
      void setSettingsBulk([
        ["lastStationSnapshot", snap],
        ["lastPlayedStation", { station: snap, ts: now }],
      ]);
    }
    void db.stations.where("id").equals(station.id).modify((s) => {
      s.plays = (s.plays || 0) + 1;
      s.lastPlayedAt = now;
    }).then((updated) => {
      // Счётчик запусков и «недавние» — часть документа станции: без сигнала
      // облако узнало бы о них только при следующей полной сверке.
      if (updated > 0 && !station.id.startsWith("pli:") && !station.id.startsWith("ambient:")) {
        markSyncKey(stationDocKey(station.syncId ?? station.id));
      }
    });
  }
}
