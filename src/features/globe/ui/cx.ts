/** Микро-хелпер классов, чтобы модуль не зависел от утилит хоста. */
export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

export const GLASS =
  "bg-[rgba(8,12,20,0.58)] backdrop-blur-xl border border-white/10 shadow-[0_8px_32px_rgba(0,0,0,0.38)]";
