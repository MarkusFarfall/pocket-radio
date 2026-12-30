import type { Station } from "../types";
import type { Meta } from "./types";
import { connectivity } from "../connectivity";
import { fixText } from "../text";
import { fetchMeta, fetchMetaViaApi } from "./meta";

/**
 * Периодически опрашивает метаданные живого потока (ICY / API) и отвечает
 * за плавный возврат к данным эфира после временного результата распознавания трека.
 */
export class MetaPoller {
  private metaTimer: number | null = null;
  private metaRevertTimer: number | null = null;

  get isPolling(): boolean {
    return this.metaTimer !== null;
  }

  stopPolling() {
    if (this.metaTimer !== null) {
      clearTimeout(this.metaTimer);
      this.metaTimer = null;
    }
  }

  clearRevert() {
    if (this.metaRevertTimer !== null) {
      window.clearTimeout(this.metaRevertTimer);
      this.metaRevertTimer = null;
    }
  }

  clearAll() {
    this.stopPolling();
    this.clearRevert();
  }

  startPolling(
    delay: number,
    opts: {
      getToken: () => number;
      getStation: () => Station | null;
      canPoll: () => boolean;
      isPlaying: () => boolean;
      isDataSaver: () => boolean;
      getCurrentMeta: () => Meta | null;
      onMeta: (station: Station, cleanMeta: Meta | null, title: string, artist: string) => void;
    }
  ) {
    const st = opts.getStation();
    if (this.metaTimer !== null || !st || !opts.canPoll()) return;
    const my = opts.getToken();
    const timer = window.setTimeout(async () => {
      const current = () => my === opts.getToken() && this.metaTimer === timer;
      try {
        if (!current() || !opts.isPlaying() || opts.isDataSaver() || !connectivity.isOnline()) return;
        const meta = (await fetchMetaViaApi(st)) ?? (current() ? await fetchMeta(st) : null);
        if (!current() || !meta) return;
        const cur = opts.getCurrentMeta();
        const title = fixText(meta.title);
        if (!title) return;
        const artist = fixText(meta.artist);
        const normArtist = artist || undefined;
        if (cur?.title !== title || cur?.artist !== normArtist) {
          opts.onMeta(st, { title, artist: normArtist }, title, artist);
        }
      } catch {
        // Некоторые серверы обрывают ответ с метаданными, пока сам эфир работает.
      } finally {
        if (current()) {
          this.metaTimer = null;
          this.startPolling(document.hidden ? 60_000 : 20_000, opts);
        }
      }
    }, delay);
    this.metaTimer = timer;
  }

  /**
   * Плавный возврат к реальным метаданным эфира после распознавания: через ms секунд
   * спрашиваем поток снова; если он отдал свежий трек — показываем его, если нет — null.
   */
  scheduleRevert(
    st: Station,
    ms: number,
    opts: {
      getToken: () => number;
      getStation: () => Station | null;
      getCurrentMeta: () => Meta | null;
      onRevert: (clean: Meta | null) => void;
    }
  ) {
    this.clearRevert();
    const my = opts.getToken();
    const sid = st.id;
    this.metaRevertTimer = window.setTimeout(() => {
      this.metaRevertTimer = null;
      void (async () => {
        if (my !== opts.getToken()) return;
        const cur = opts.getStation();
        if (!cur || cur.id !== sid) return;
        const fresh = (await fetchMetaViaApi(cur)) ?? (await fetchMeta(cur));
        if (my !== opts.getToken() || opts.getStation()?.id !== sid) return;
        const clean =
          fresh && fixText(fresh.title)
            ? { title: fixText(fresh.title), artist: fresh.artist ? fixText(fresh.artist) : undefined }
            : null;
        if ((opts.getCurrentMeta()?.title ?? null) === (clean?.title ?? null)) return;
        opts.onRevert(clean);
      })();
    }, ms);
  }
}
