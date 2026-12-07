import {
  AudioLines, Baby, BookOpen, Brain, Cloud, Coffee, Disc3, Drum, Flame, Globe, Guitar, Headphones, House, Landmark, Leaf, Mic,
  Moon, Mountain, Music, Music2, Newspaper, PartyPopper, Piano, Podcast, Radio, Rocket, Skull, Sparkles, Sun, Sunrise,
  TreePine, Trophy, Waves, Wind, Zap, type LucideIcon,
} from "lucide-react";

/** Набор значков для станций без логотипа: `icon: "g:piano"` в данных станции. */
export const GLYPHS: Record<string, { icon: LucideIcon; label: string }> = {
  radio: { icon: Radio, label: "Радио" },
  music: { icon: Music, label: "Музыка" },
  music2: { icon: Music2, label: "Ноты" },
  piano: { icon: Piano, label: "Пианино" },
  guitar: { icon: Guitar, label: "Гитара" },
  drum: { icon: Drum, label: "Ударные" },
  mic: { icon: Mic, label: "Микрофон" },
  headphones: { icon: Headphones, label: "Наушники" },
  disc: { icon: Disc3, label: "Пластинка" },
  audio: { icon: AudioLines, label: "Волна" },
  waves: { icon: Waves, label: "Море" },
  coffee: { icon: Coffee, label: "Кофе" },
  leaf: { icon: Leaf, label: "Природа" },
  tree: { icon: TreePine, label: "Лес" },
  mountain: { icon: Mountain, label: "Горы" },
  wind: { icon: Wind, label: "Ветер" },
  sun: { icon: Sun, label: "Солнце" },
  sunrise: { icon: Sunrise, label: "Рассвет" },
  moon: { icon: Moon, label: "Ночь" },
  cloud: { icon: Cloud, label: "Облако" },
  flame: { icon: Flame, label: "Огонь" },
  zap: { icon: Zap, label: "Молния" },
  rocket: { icon: Rocket, label: "Ракета" },
  sparkles: { icon: Sparkles, label: "Искры" },
  party: { icon: PartyPopper, label: "Праздник" },
  skull: { icon: Skull, label: "Метал" },
  baby: { icon: Baby, label: "Дети" },
  book: { icon: BookOpen, label: "Книги" },
  brain: { icon: Brain, label: "Фокус" },
  globe: { icon: Globe, label: "Мир" },
  home: { icon: House, label: "Дом" },
  landmark: { icon: Landmark, label: "Классика" },
  news: { icon: Newspaper, label: "Новости" },
  podcast: { icon: Podcast, label: "Подкаст" },
  trophy: { icon: Trophy, label: "Спорт" },
};

export function glyphIcon(icon?: string): LucideIcon | null {
  if (icon && icon.startsWith("g:")) return GLYPHS[icon.slice(2)]?.icon ?? null;
  return null;
}
