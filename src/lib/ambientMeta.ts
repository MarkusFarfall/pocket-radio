export type SceneId = "drift" | "lofi" | "lounge" | "pulse" | "piano" | "rain" | "waves";

export interface SceneInfo {
  id: SceneId;
  title: string;
  desc: string;
  /** ключ значка из glyphs.ts */
  glyph: string;
}

export const SCENES: SceneInfo[] = [
  { id: "drift", title: "Дрейф", desc: "Медленные пады и далёкие колокольчики", glyph: "waves" },
  { id: "lofi", title: "Lo-Fi кафе", desc: "Тёплые аккорды, винил и неспешный бит", glyph: "coffee" },
  { id: "lounge", title: "Джаз-лаунж", desc: "Контрабас, щётки и электропиано", glyph: "piano" },
  { id: "pulse", title: "Ночной пульс", desc: "Мягкий синтвейв с арпеджио", glyph: "audio" },
  { id: "piano", title: "Тихое пианино", desc: "Медленные аккорды в большом зале", glyph: "music2" },
  { id: "rain", title: "Дождь", desc: "Шум дождя за окном и далёкий гром", glyph: "cloud" },
  { id: "waves", title: "Прибой", desc: "Накат волн и тёплый дрон", glyph: "wind" },
];

export function sceneInfo(id: string): SceneInfo {
  return SCENES.find((s) => s.id === id) ?? SCENES[0];
}

/** Какая сцена подходит станции по жанру, тегам и настроению. */
export function sceneFor(s: { genre?: string; mood?: string; tags?: string[]; name?: string }): SceneId {
  const text = `${s.genre ?? ""} ${(s.tags ?? []).join(" ")} ${s.name ?? ""}`.toLowerCase();
  const mood = (s.mood ?? "").toLowerCase();
  if (/lo-?fi|chillhop|study|coffee|кофе/.test(text)) return "lofi";
  if (/джаз|jazz|блюз|blues|swing|lounge|лаунж/.test(text)) return "lounge";
  if (/классик|classical|opera|опера|детям|kids/.test(text)) return "piano";
  if (/электрон|electro|techno|house|trance|dance|dnb|synth|phonk|vapor|рок|rock|метал|metal/.test(text) || mood === "энергия") return "pulse";
  if (/хип|hip|rap|ретро|retro|инди|indie|поп|pop|кантри|country|регги|reggae/.test(text) || mood === "ностальгия") return "lofi";
  if (/новост|news|разговор|talk|подкаст|podcast/.test(text)) return "rain";
  if (mood === "ночное") return "waves";
  return "drift";
}
