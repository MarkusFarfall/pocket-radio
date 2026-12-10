/**
 * Русские причины сбоя воспроизведения (аудит v2: M2/F-02/m21).
 * Браузер отдаёт MediaError-сообщения по-английски ("Failed to load because no
 * supported source was found.") — переводим в понятную причину, сырую строку
 * прячем в «Подробности» карточки ошибки.
 */

const CYRILLIC = /[\u0400-\u04FF]/;

/** Техническая строка уже по-русски — отдаём как есть. */
export function isRawRussianMessage(message: string | null | undefined): boolean {
  return !!message && CYRILLIC.test(message);
}

/** Карта типовых английских сообщений/кодов MediaError → причина по-русски. */
export function describeMediaError(raw: string | null | undefined, url?: string): string {
  if (isRawRussianMessage(raw)) return raw as string;
  const s = (raw ?? "").toLowerCase();

  // NotSupportedError / MEDIA_ERR_SRC_NOT_SUPPORTED (код 4)
  if (s.includes("supported source") || s.includes("no supported") || s.includes("not suitable") || s.includes("format") || s.includes("demuxer")) {
    if (url && /^http:\/\//i.test(url)) return "Браузер блокирует http-поток на https-странице. Используйте https-адрес";
    return "Формат не поддерживается или адрес недоступен";
  }
  // MEDIA_ERR_NETWORK (код 2) и обрывы загрузки
  if (s.includes("network") || s.includes("fetch") || s.includes("interrupted") || s.includes("timed out") || s.includes("connection") || s.includes("load failed")) {
    return "Сетевая ошибка — поток недоступен";
  }
  // MEDIA_ERR_DECODE (код 3)
  if (s.includes("decode") || s.includes("decoding")) return "Ошибка декодирования аудио";
  if (s.includes("aborted") || s.includes("abort")) return "Загрузка потока прервана";
  if (s.includes("not allowed") || s.includes("permission")) return "Браузер не дал запустить звук — нажмите играть ещё раз";
  if (s.includes("empty") || s.includes("no source") || s.includes("src")) return "Адрес потока пуст или некорректен";

  // Уже кириллица не нужна, но и англ. мусор наружу не показываем
  return "Не удалось воспроизвести поток";
}

/** Причина из деталей HLS (hls.js отдаёт английские code-строки). */
export function describeHlsDetails(details: string): string {
  const d = details.toLowerCase();
  if (d.includes("manifest")) return "Манифест потока не загрузился — адрес или сервер недоступны";
  if (d.includes("buffer") || d.includes("stall")) return "Поток перестал передавать данные";
  if (d.includes("gap")) return "В потоке обнаружен разрыв — пытаемся восстановиться";
  return `Ошибка HLS-потока (${details})`;
}
