let mainEl: HTMLElement | null = null;

export function registerMainScroller(el: HTMLElement | null): void {
  mainEl = el;
}

export function getMainScroller(): HTMLElement | null {
  return mainEl ?? document.querySelector<HTMLElement>("main");
}

export function scrollMainToTop(behavior: ScrollBehavior = "instant"): void {
  getMainScroller()?.scrollTo({ top: 0, behavior });
}
