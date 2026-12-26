import { useEffect, useRef, useState } from "react";
import { toast } from "./toast";

const SUPPORTED_DROP_RE = /\.(?:m3u8?|pls|json)$/i;
const AUDIO_DROP_RE = /\.(?:mp3|m4a|aac|ogg|oga|opus|flac|wav|weba)$/i;
const isDroppedAudio = (f: File) => f.type.startsWith("audio/") || AUDIO_DROP_RE.test(f.name);

/** Перетаскивание аудиофайлов и файлов плейлиста (M3U, M3U8, PLS, JSON) в окно. Возвращает true, пока файл над окном. */
export function useFileDrop(onAudioFiles?: (files: File[]) => void | Promise<void>): boolean {
  const [dragging, setDragging] = useState(false);
  const onAudioRef = useRef(onAudioFiles);
  onAudioRef.current = onAudioFiles;

  useEffect(() => {
    let depth = 0;
    const has = (e: DragEvent) => !!e.dataTransfer?.types?.includes("Files");
    const enter = (e: DragEvent) => {
      if (!has(e)) return;
      e.preventDefault();
      depth++;
      setDragging(true);
    };
    const over = (e: DragEvent) => has(e) && e.preventDefault();
    const leave = (e: DragEvent) => {
      if (!has(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) setDragging(false);
    };
    const drop = async (e: DragEvent) => {
      if (!has(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      const files = Array.from(e.dataTransfer?.files ?? []);
      const playlistFiles = files.filter((f) => SUPPORTED_DROP_RE.test(f.name));
      const playlistSet = new Set(playlistFiles);
      const audioFiles = files.filter((f) => !playlistSet.has(f) && isDroppedAudio(f));
      if (!playlistFiles.length && !audioFiles.length) {
        if (files.length) toast("Поддерживаются аудиофайлы (MP3, FLAC, WAV, M4A, OGG) и плейлисты M3U, PLS, JSON", "info");
        return;
      }
      if (playlistFiles.length) {
        const { importFile } = await import("./importer");
        for (const f of playlistFiles) await importFile(f);
      }
      if (audioFiles.length && onAudioRef.current) await onAudioRef.current(audioFiles);
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, []);

  return dragging;
}
