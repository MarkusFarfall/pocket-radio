/** Shared stream-proxy constants (api/stream + functions/api/stream). */
export const PASSTHROUGH_HEADERS = [
  "content-type", "content-length", "accept-ranges", "content-range",
  "icy-name", "icy-genre", "icy-br", "icy-url",
] as const;

export function isAudioContentType(ct: string): boolean {
  return /^audio\//i.test(ct) || /^application\/ogg/i.test(ct) || /^video\//i.test(ct) || /^multipart\/form-data/i.test(ct);
}
