import { useEffect, useState, type ReactNode } from "react";
import { CloudOff, Database, Headphones, Palette, Smartphone, UserRound, type LucideIcon } from "lucide-react";
import { ChevronDown } from "lucide-react";
import { cn } from "../../../utils/cn";
import type { AuthUser, Playlist, Station } from "../../types";
import { type SceneId } from "../../../lib/ambientMeta";

export type Section = "profile" | "appearance" | "playback" | "offline" | "data" | "device";
export const SECTIONS: { id: Section; label: string; hint: string; icon: LucideIcon; hue: number }[] = [
  { id: "profile", label: "Аккаунт", hint: "Профиль и облако", icon: UserRound, hue: 215 },
  { id: "appearance", label: "Оформление", hint: "Цвета и стиль интерфейса", icon: Palette, hue: 330 },
  { id: "playback", label: "Плеер", hint: "Звук, экран, запуск", icon: Headphones, hue: 150 },
  { id: "offline", label: "Без интернета", hint: "Эмбиент и офлайн", icon: CloudOff, hue: 195 },
  { id: "data", label: "Данные", hint: "Копии, импорт, проверка", icon: Database, hue: 28 },
  { id: "device", label: "Устройство", hint: "Установка, диагностика", icon: Smartphone, hue: 270 },
];

export const SCENE_HUES: Record<SceneId, number> = {
  drift: 205,
  lofi: 38,
  lounge: 295,
  pulse: 335,
  piano: 85,
  rain: 225,
  waves: 175,
};

export const INDEX: [Section, string, string][] = [
  ["profile", "Аккаунт", "профиль имя логин войти выйти гость аватар пароль"],
  ["profile", "Полная синхронизация", "облако устройства плейлисты история"],
  ["appearance", "Светлая или тёмная", "тема режим ночной тёмная светлая"],
  ["appearance", "Динамический фон", "живой фон шейдер аврора пульсар частицы космос визуализация полный экран качество энергосбережение энергия эко батарея оптимизация заморозка вкладка фон"],
  ["appearance", "Частота кадров фона", "30 60 фпс fps плавность"],
  ["appearance", "Палитра динамического фона", "переход цветов палитра киберпанк винил аврора стекло синхронизация темы"],
  ["appearance", "Цвет интерфейса", "палитра акцент оттенок цвет"],
  ["appearance", "Скругления", "форма углы радиус"],
  ["appearance", "Размер интерфейса", "масштаб крупный мелкий текст"],
  ["appearance", "Движение обложки", "анимация кольца кольца дрейф тишина сияние без движения"],
  ["appearance", "Окрашивать по станции", "подсветка цвет станции"],
  ["appearance", "Меньше анимаций", "движение батарея эффекты"],
  ["playback", "Экономия трафика", "мобильный интернет качество hls"],
  ["playback", "Не гасить экран", "экран сон wake lock"],
  ["playback", "Автозапуск последней станции", "автоплей старт"],
  ["playback", "Таймер сна", "сон уснуть остановить"],
  ["playback", "Эквалайзер", "бас высокие частоты полосы пресеты"],
  ["playback", "Машина времени прямого эфира", "перемотка эфира буфер отмотка назад"],
  ["playback", "Стартовый раздел", "главная каталог начальный"],
  ["offline", "Когда интернет вернётся", "связь вернулась возврат в эфир спросить остаться офлайн"],
  ["offline", "Сцены эмбиента", "дождь пианино джаз lo-fi прибой"],
  ["data", "Скачать резервную копию", "экспорт json m3u бэкап"],
  ["data", "Импорт", "m3u pls json файл ссылка текст"],
  ["data", "Проверка доступности", "здоровье станций мёртвые"],
  ["data", "Очистка", "статистика сессии сброс стереть каталог"],
  ["device", "На домашний экран", "установка приложение pwa иконка"],
  ["device", "Занято места", "хранилище размер память"],
  ["device", "Диагностика", "проверка поддержка браузер hls форматы"],
  ["device", "Сбросить оформление", "по умолчанию вернуть тему стиль"],
];

export const SYNC_DOCS_SQL = `create table if not exists public.sync_docs (
  user_id uuid not null references auth.users (id) on delete cascade,
  key text not null,
  data jsonb,
  deleted boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);
alter table public.sync_docs enable row level security;
create policy "sync_docs_all_own" on public.sync_docs
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);`;

export interface SettingsProps {
  stations: Station[];
  playlists?: Playlist[];
  online: boolean;
  user: AuthUser | null;
  onAccount: () => void;
  onAuth: () => void;
  onEqualizer: () => void;
  onShortcuts?: () => void;
  onShowOffline?: () => void;
  onShowRecovery?: () => void;
  onClearStations: () => void;
  onInstall?: () => void;
  initialSection?: Section;
}

/** Свёрнутые блоки «Тонкая настройка» текущей секции: поиск настроек раскрывает их, чтобы доскроллить до строки. */
const advancedRevealers = new Set<() => void>();
export function revealAdvanced() {
  advancedRevealers.forEach((f) => f());
}

/** Нишевые регуляторы, спрятанные за «Тонкая настройка»: основные — сразу на виду. */
export function Advanced({ children, label = "Тонкая настройка" }: { children: ReactNode; label?: string }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const reveal = () => setOpen(true);
    advancedRevealers.add(reveal);
    return () => {
      advancedRevealers.delete(reveal);
    };
  }, []);
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="mt-0.5 flex items-center gap-1.5 rounded-lg px-1 py-1.5 text-[13px] font-semibold text-muted transition hover:text-ink"
      >
        <ChevronDown size={15} className={cn("transition-transform duration-200", open && "rotate-180")} />
        {label}
      </button>
      {open && children}
    </div>
  );
}
