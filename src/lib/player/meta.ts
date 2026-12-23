import type { Station } from "../types";
import type { Meta } from "./types";
import { fixText } from "../text";
import { isLanUrl } from "../templates";

/** Метаданные эфира через наш серверный шлюз: CORS и mixed content больше не помеха. */
export async function fetchMetaViaApi(st: Station): Promise<Meta | null> {
  if (st.kind === "lan" || isLanUrl(st.url)) return null;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch("/api/nowplaying", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: st.url }),
      signal: ctl.signal,
      cache: "no-store",
    });
    if (!r.ok) return null;
    const j = (await r.json()) as { title?: string; artist?: string };
    const title = fixText(j.title ?? "");
    if (!title) return null;
    return { title, artist: j.artist ? fixText(j.artist) : undefined };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchMeta(st: Station): Promise<Meta | null> {
  let u: URL;
  try {
    u = new URL(st.url);
  } catch {
    return null;
  }
  const get = async (path: string) => {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 4000);
    try {
      const r = await fetch(u.origin + path, { signal: ctl.signal, cache: "no-store" });
      if (!r.ok) return null;
      return await r.text();
    } catch {
      return null;
    } finally {
      clearTimeout(t);
      ctl.abort();
    }
  };
  const split = (s: string): Meta => {
    s = fixText(s);
    const i = s.indexOf(" - ");
    return i > 0 ? { artist: s.slice(0, i).trim(), title: s.slice(i + 3).trim() } : { title: s.trim() };
  };
  if (st.kind === "shoutcast") {
    const r = await get("/currentsong?sid=1");
    if (r) {
      const txt = r.trim();
      if (txt && !txt.includes("<")) return split(txt);
    }
    const r2 = await get("/7.html");
    if (r2) {
      const body = r2.replace(/<[^>]*>/g, "").trim();
      const parts = body.split(",");
      if (parts.length >= 7) return split(parts.slice(6).join(","));
    }
    return null;
  }
  const r = await get("/status-json.xsl");
  if (!r) return null;
  try {
    const j = JSON.parse(r);
    const src = j?.icestats?.source;
    const arr = Array.isArray(src) ? src : src ? [src] : [];
    const mount = arr.find((s: { listenurl?: string }) => s.listenurl && s.listenurl.endsWith(u.pathname)) ?? arr[0];
    const title: string | undefined = mount?.title || mount?.yp_currently_playing;
    if (!title) return null;
    if (mount.artist) return { artist: mount.artist, title };
    return split(title);
  } catch {
    return null;
  }
}
