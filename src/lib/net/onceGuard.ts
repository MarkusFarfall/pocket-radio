/**
 * Единый одноразовый предохранитель (K3 net-kernel): «сделать не чаще раза за окно»
 * в рамках сессии. Вместо личных sessionStorage-ключей у каждого механизма
 * (перезагрузка при протухшем чанке, подсказка выхода на корне, …) — один формат.
 */

const PREFIX = "pr.once.";

/** true — действие разрешено (и окно сразу занято); false — недавно уже было. */
export function onceAllowed(key: string, windowMs: number): boolean {
  try {
    const last = Number(sessionStorage.getItem(PREFIX + key) ?? 0);
    if (Date.now() - last < windowMs) return false;
    sessionStorage.setItem(PREFIX + key, String(Date.now()));
    return true;
  } catch {
    /* хранилище недоступно — предохранитель не держит, разрешаем */
    return true;
  }
}
