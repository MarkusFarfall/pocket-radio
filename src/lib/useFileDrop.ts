import { useEffect, useState } from "react";
import { importFile } from "./importer";
import { toast } from "./toast";

const SUPPORTED_DROP_RE = /\.(?:m3u8?|pls|json)$/i;

/** Перетаскивание файлов плейлиста (M3U, M3U8, PLS, JSON) в окно. Возвращает true, пока файл над окном. */
export function useFileDrop(): boolean {
  const [dragging, setDragging] = useState(false);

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
      const accepted = files.filter((f) => SUPPORTED_DROP_RE.test(f.name));
      if (!accepted.length) {
        if (files.length) toast("Поддерживаются только файлы M3U, M3U8, PLS или JSON", "info");
        return;
      }
      for (const f of accepted) await importFile(f);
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
