import { useEffect, useState, type RefObject } from "react";

/**
 * Виртуальное окно для длинных списков: в DOM только видимые строки + две распорки.
 *
 * Формула универсальна: видимой зоной считается пересечение списка с вьюпортом
 * (getBoundingClientRect уже учитывает прокрутку ЛЮБОГО предка), поэтому хук работает
 * и когда скроллится <main> оболочки, и когда список скроллит сам себя
 * (список дорожек в модалке релиза), и на мобильной раскладке. События скролла
 * ловятся capture-слушателем на window — они приходят от любого скролл-предка.
 *
 * Высота строки калибруется по факту через ResizeObserver (режимы comfortable/compact,
 * шрифты, мобильные). Распорки-заполнители помечены data-pad="1" и в калибровке
 * не участвуют: после сдвига окна первым ребёнком UL становится именно распорка.
 */
export function useVirtualWindow(
  ref: RefObject<HTMLUListElement | null>,
  count: number,
  estimate: number,
  enabled: boolean,
) {
  const [rowH, setRowH] = useState(estimate);
  // первый кадр не должен монтировать весь список: стартуем с 24 строк, эффект сузит/расширит
  const [range, setRange] = useState(() => ({ start: 0, end: enabled ? Math.min(count, 24) : count }));
  // калибровка высоты строки по факту
  useEffect(() => {
    if (!enabled) return;
    const ul = ref.current;
    if (!ul) return;
    const ro = new ResizeObserver(() => {
      // первый НАСТОЯЩИЙ ряд: распорки-заполнители (data-pad) не являются строками
      const li = [...ul.children].find((c) => !(c instanceof HTMLElement && c.dataset.pad === "1")) as HTMLElement | undefined;
      const h = li?.offsetHeight ?? 0;
      if (h > 10 && h < 200) setRowH((prev) => (Math.abs(prev - h) > 2 ? h : prev));
    });
    ro.observe(ul);
    return () => ro.disconnect();
  }, [enabled, ref]);
  useEffect(() => {
    if (!enabled) {
      setRange({ start: 0, end: count });
      return;
    }
    let raf = 0;
    const compute = () => {
      raf = 0;
      const el = ref.current;
      if (!el) return;
      const vh = window.innerHeight || 800;
      const rect = el.getBoundingClientRect();
      // видимая зона = пересечение списка с вьюпортом. Высоту скролл-предка брать
      // нельзя: у «ненастоящего» overflow-предка она равна всей высоте контента,
      // и окно распахнулось бы на весь список.
      const clipTop = Math.max(0, rect.top);
      const clipBottom = Math.min(vh, rect.bottom);
      // опережение 8 строк в обе стороны — запас на быстрый скролл
      const start = Math.max(0, Math.floor((clipTop - rect.top) / rowH) - 8);
      const end = Math.max(start + 1, Math.min(count, Math.ceil((clipBottom - rect.top) / rowH) + 8));
      setRange((prev) => (prev.start === start && prev.end === end ? prev : { start, end }));
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(compute);
    };
    compute();
    // capture: ловим scroll любого скроллера (<main>, сам ul, window); passive — не мешаем скроллу
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("resize", onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [count, rowH, enabled, ref]);
  const safeStart = Math.min(range.start, Math.max(0, count - 1));
  const safeEnd = Math.max(range.end, Math.min(count, safeStart + 1));
  return {
    start: safeStart,
    end: safeEnd,
    rowH,
    padTop: safeStart * rowH,
    padBottom: Math.max(0, (count - safeEnd) * rowH),
  };
}
