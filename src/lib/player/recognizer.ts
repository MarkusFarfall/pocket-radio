import { fixText } from "../text";
import { mixedContentRisk } from "../templates";
import type { Station } from "../types";
import type { Meta, TrackEntry } from "./types";

export interface RecognizeHost {
  getStation: () => Station | null;
  hasFallback: () => boolean;
  getHistory: () => TrackEntry[];
  getRecentSlice: (sec: number) => { bytes: Uint8Array; mime: string } | null;
  getWebAudioTap: () => { context: AudioContext; node: AudioNode } | null;
  applyMatch: (meta: Meta, history: TrackEntry[]) => void;
}

/** Распознаёт текущий эфир/трек и дедуплицирует результат в истории воспроизведения. */
export async function recognizeCurrentTrack(
  host: RecognizeHost,
  signal: AbortSignal,
  onProgress?: (p: import("../trackRecognizer").RecognizeProgress) => void
): Promise<import("../trackRecognizer").RecognizeOutcome> {
  const st = host.getStation();
  if (!st || host.hasFallback() || st.id.startsWith("ambient:")) {
    return { status: "error", message: "Включите радиостанцию или трек для распознавания" };
  }
  const { recognizeCurrentBroadcast } = await import("../trackRecognizer");
  let cleanUrl = st.url;
  if ((st.kind === "hls" || st.kind === "http" || st.kind === "shoutcast") && mixedContentRisk(cleanUrl)) {
    cleanUrl = cleanUrl.replace(/^http:\/\//i, "https://");
  }
  const outcome = await recognizeCurrentBroadcast(
    {
      getRecentSlice: host.getRecentSlice,
      getWebAudioTap: host.getWebAudioTap,
      streamUrl: st.kind === "lan" || st.kind === "hls" ? null : cleanUrl,
    },
    signal,
    onProgress
  );

  if (outcome.status === "matched" && host.getStation()?.id === st.id) {
    const title = fixText(outcome.track.title);
    const artist = fixText(outcome.track.artist);
    if (title) {
      const currentHistory = host.getHistory();
      const first = currentHistory[0];
      const alreadySame =
        first?.title.toLowerCase() === title.toLowerCase() &&
        (first?.artist ?? "").toLowerCase() === artist.toLowerCase();
      const history = alreadySame
        ? currentHistory
        : [
            {
              title,
              artist: artist || undefined,
              ts: Date.now(),
              stationId: st.id,
              stationName: st.name,
              logo: outcome.track.coverUrl || st.logo,
            },
            ...currentHistory,
          ].slice(0, 30);
      host.applyMatch({ title, artist: artist || undefined }, history);
    }
  }
  return outcome;
}
