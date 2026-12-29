# Pocket Radio — DESIGN.md

Единая дизайн-система **Tint + Obsidian Glass** (собрана по принципам *Impeccable*, *Emil Kowalski `emil-design-eng`*, *Vercel Web Design Guidelines* и *Legible Glassmorphism*).

## 1. Философия и цвет
- **База**: нейтральная «бумага + чернила» (`--bg`, `--surface`, `--surface-2`, `--ink`, `--muted`), а весь цвет интерфейса приходит от играющей станции через анимируемый OKLCH-оттенок `--tint-h` (`src/design/tokens.css`).
- **Контраст**: текст обязан держать ≥ 4.5:1 во всех 4 комбинациях (`Light / Dark × DynamicBg Off / On`).

## 2. Типографика
- **Display**: `Unbounded Variable` (`font-display`) — заголовки экранов, герой, крупные цифры KPI (всегда с `.tnum` / `tabular-nums`).
- **UI / Body**: `Onest Variable` (`font-sans`) — основной текст, кнопки, списки, метаданные.

## 3. Лестница поверхностей (Elevation & Glass)
1. **Base (`z-0`)**: фон темы или WebGL2-сцена «Obsidian Liquid Mesh».
2. **Cards / Tiles (`.card`, `.tile-air`)**: полупрозрачное стекло (`--air-card`) + 1px грань (`--air-card-border`) + верхний блик (`--air-spec`), **без** `backdrop-filter` (чтобы держать 60 FPS на длинных списках).
3. **Elevated Chrome (`.sidebar-air`, `.seg-dock`, `.island`, `.modal-panel`)**: матовое стекло с `backdrop-filter: blur(var(--bg-blur)) saturate(1.28)` и мягкой тенью.

## 4. Единый язык анимаций (`emil-design-eng`)
- **Кривые**:
  - `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)` — базовый стандарт для UI.
  - `--ease-in-out: cubic-bezier(0.77, 0, 0.175, 1)` — перемещения внутри экрана.
  - `--ease-drawer: cubic-bezier(0.32, 0.72, 0, 1)` — мобильные шторки (bottom sheets).
- **Тайминги**: кнопки/чипы `140–180ms`, переключатели `200–240ms`, модалки/шторки `220–260ms` (выход быстрее входа: `160–180ms`).
- **Правила**:
  - Только `transform` и `opacity` (никаких `transition: all` и `scale(0)`).
  - Подъёмы `:hover` обёрнуты в `@media (hover: hover) and (pointer: fine)` — никаких залипаний на тачскринах.
  - Клавиатурные хоткеи и Command Palette открываются мгновенно.
