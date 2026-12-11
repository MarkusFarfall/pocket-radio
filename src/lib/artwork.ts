/** True for generic audio visualizations/thumbnails that should never be treated as album art. */
export function isPlaceholderArtwork(source?: string | null): boolean {
  if (!source || /^data:image\//i.test(source)) return false;
  let decoded = source;
  try {
    decoded = decodeURIComponent(source);
  } catch {
    // Inspect the raw URL when its percent escapes are malformed.
  }
  const normalized = decoded.replace(/\\/g, "/").toLowerCase();
  if (/archive\.org\/services\/img\//i.test(normalized)) return true;
  // Archive.org auto-generates per-track waveform .png files for every audio upload unless named cover/front/folder/artwork/album
  if (/(?:^|\/\/|\/)(?:[\w-]+\.)*archive\.org\/(?:download|(?:\d+\/)?items)\/[^?#]+\.png(?:$|[?#])/i.test(normalized)) {
    const fileName = normalized.split("?")[0].split("#")[0].split("/").pop() ?? "";
    if (!/(?:^|[/_ .-])(?:cover|front|folder|artwork|album)(?:[/_ .-]|$)/i.test(fileName)) {
      return true;
    }
  }
  return /(?:^|[\/_.-])(?:waveform|spectrogram|__ia|itemimage|_thumb|audio[-_]?preview|visuali[sz]ation)(?=$|[\/_.?#-])/i.test(normalized);
}

let waveformProbeCtx: CanvasRenderingContext2D | null | undefined;

function getWaveformProbeContext(): CanvasRenderingContext2D | null {
  if (waveformProbeCtx !== undefined) return waveformProbeCtx;
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = 32;
  canvas.height = 32;
  waveformProbeCtx = canvas.getContext("2d", { willReadFrequently: true });
  return waveformProbeCtx;
}

/** Detects Archive-style black-and-tinted/light audio wave thumbnails, including saved data URLs. */
export function isGeneratedWaveformCover(image: HTMLImageElement): boolean {
  if (typeof document === "undefined" || !image.complete || image.naturalWidth < 32 || image.naturalHeight < 32) return false;
  try {
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    const context = getWaveformProbeContext();
    if (!context) return false;
    // White backdrop so transparent wave cutouts inside black PNGs also register as bright center bands
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, 32, 32);
    context.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, 32, 32);
    const pixels = context.getImageData(0, 0, 32, 32).data;
    const luminance = (x: number, y: number) => {
      const at = (y * 32 + x) * 4;
      return pixels[at] * 0.2126 + pixels[at + 1] * 0.7152 + pixels[at + 2] * 0.0722;
    };
    let dark = 0;
    let light = 0;
    let count = 0;
    let topBottomDark = 0;
    let topBottomCount = 0;
    let centerLight = 0;
    let centerCount = 0;
    const columnLight: number[] = [];
    for (let x = 3; x < 29; x++) {
      let inBand = 0;
      for (let y = 0; y < 32; y++) {
        const value = luminance(x, y);
        count++;
        if (value < 65) dark++;
        if (value > 150) light++;
        if (y >= 1 && y <= 4 || y >= 27 && y <= 30) {
          topBottomCount++;
          if (value < 55) topBottomDark++;
        }
        if (y >= 13 && y <= 18) {
          centerCount++;
          if (value > 150) centerLight++;
        }
        if (y >= 7 && y <= 24 && value > 150) inBand++;
      }
      columnLight.push(inBand / 18);
    }
    const average = columnLight.reduce((sum, value) => sum + value, 0) / columnLight.length;
    const spread = Math.sqrt(columnLight.reduce((sum, value) => sum + (value - average) ** 2, 0) / columnLight.length);
    if (
      dark / count > 0.22 &&
      light / count > 0.18 &&
      topBottomDark / topBottomCount > 0.85 &&
      centerLight / centerCount > 0.75 &&
      // Аудит v2: у Archive-заглушек амплитуда бывает почти ровной — порог 0.045 вместо 0.055
      spread > 0.045
    )
      return true;

    // Полностью обесцвеченная картинка с РОВНОЙ широкой светлой полосой и тёмными
    // краями (у Archive-заглушек амплитуда волны часто почти постоянная — первый
    // тест её пропускал). Настоящие ч/б обложки спасает требование длинной полосы.
    let grayish = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const mx = Math.max(pixels[i], pixels[i + 1], pixels[i + 2]);
      const mn = Math.min(pixels[i], pixels[i + 1], pixels[i + 2]);
      // Аудит v2: ахроматичность с допуском на тёплый оттенок бумаги (кремовые #f4dfd5 — тоже «ч/б»)
      if (mx - mn < 24 || (mx > 0 && (mx - mn) / mx < 0.18)) grayish++;
    }
    if (grayish / count > 0.96 && dark / count > 0.15) {
      const rowLight: number[] = [];
      for (let y = 0; y < 32; y++) {
        let lit = 0;
        for (let x = 3; x < 29; x++) if (luminance(x, y) > 150) lit++;
        rowLight.push(lit / 26);
      }
      let run = 0, bestRun = 0, bestEnd = 0;
      rowLight.forEach((f, y) => {
        if (f > 0.45) {
          run++;
          if (run > bestRun) { bestRun = run; bestEnd = y; }
        } else run = 0;
      });
      if (bestRun >= 10) {
        const start = bestEnd - bestRun + 1;
        const darkAside =
          rowLight.slice(0, start).filter((f) => f < 0.2).length +
          rowLight.slice(bestEnd + 1).filter((f) => f < 0.2).length;
        if (darkAside > (32 - bestRun) * 0.8) return true;
      }
    }
    return false;
  } catch {
    // Cross-origin images without CORS approval cannot be inspected; their URL is filtered separately.
    return false;
  }
}

/** One policy for storage and display: keep real data artwork and upgrade legacy HTTP logos. */
export function artworkUrl(value?: string | null): string | undefined {
  if (!value) return undefined;
  const source = value.trim();
  // Собственные same-origin прокси обложек (/api/archive-file?mode=cover, /api/logo) —
  // мы их записали сами, они безопасны и должны выживать при перечитывании хранилища.
  if (/^\/api\/(?:archive-file\?mode=cover|logo\?)/.test(source)) return source;
  if (isPlaceholderArtwork(source)) return undefined;
  if (/^data:image\/(?:jpeg|jpg|png|webp|gif|avif|svg\+xml|bmp|x-icon|vnd\.microsoft\.icon)[;,]/i.test(source)) return source;
  try {
    const url = new URL(source.startsWith("//") ? `https:${source}` : source);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return undefined;
    url.protocol = "https:";
    return url.href;
  } catch {
    return undefined;
  }
}
