/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** Облегчённая сборка hls.js (без субтитров, alternate-audio, DRM, interstitials) — см. exports пакета. */
declare module "hls.js/light" {
  export * from "hls.js";
  export { default } from "hls.js";
}
