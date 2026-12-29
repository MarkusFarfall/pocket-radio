import { Component, type ErrorInfo, type ReactNode } from "react";
import { isStorageBlocked } from "../../lib/safeStorage";
import { onceAllowed } from "../../lib/net/onceGuard";

/**
 * Верхняя страховка (аудит №39/40): вместо белого экрана — понятная карточка.
 * Особый случай: браузер запретил локальное хранилище — объясняем это словами,
 * приложение всё равно можно открыть (данные живут в памяти до перезагрузки).
 */
/** Старая вкладка после нового деплоя: хэши lazy-чанков сменились, импорт падает.
 *  Вместо экрана краша — один тихий reload (guard против цикла перезагрузок). */
export function isStaleChunkError(error: Error): boolean {
  return /failed to fetch dynamically imported module|error loading dynamically imported module|importing a module script|preload failed|chunkloaderror/i.test(error.message ?? "");
}

export function reloadOnceForStaleChunk(): boolean {
  if (!onceAllowed("chunkReload", 20_000)) return false;
  location.reload();
  return true;
}

export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[ErrorBoundary]", error, info.componentStack);
    // Старая вкладка после деплоя: молча перезагружаемся вместо «Что-то сломалось».
    if (isStaleChunkError(error)) reloadOnceForStaleChunk();
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const storageBlocked = isStorageBlocked();
    const detail = `${error.name || "Error"}: ${error.message || "Unknown error"}`;
    return (
      <div style={{ minHeight: "100dvh", display: "grid", placeItems: "center", padding: "1.5rem", background: "var(--bg, #f1efe8)" }}>
        <div style={{ maxWidth: "26rem", width: "100%", background: "var(--surface, #fff)", borderRadius: "1.25rem", padding: "1.75rem", boxShadow: "0 10px 40px rgba(0,0,0,.14)" }}>
          <h1 style={{ fontSize: "1.15rem", fontWeight: 700, marginBottom: ".6rem" }}>
            {storageBlocked ? "Браузер запретил локальное хранилище" : "Что-то сломалось"}
          </h1>
          <p style={{ fontSize: ".92rem", lineHeight: 1.5, color: "var(--muted, #6c685c)" }}>
            {storageBlocked ? (
              <>
                Режим приватного окна или политика браузера блокируют данные сайта. Разрешите хранилище или
                откройте приложение в обычном окне — до этого оно будет работать без сохранения станций и настроек.
              </>
            ) : (
              <>Интерфейс упал с непредвиденной ошибкой. Перезагрузка обычно помогает; данные не пострадали.</>
            )}
          </p>
          {!storageBlocked && (
            <details style={{ marginTop: ".75rem", fontSize: ".76rem", color: "var(--muted, #6c685c)" }}>
              <summary style={{ cursor: "pointer", userSelect: "none" }}>Подробности ошибки</summary>
              <pre style={{ marginTop: ".4rem", padding: ".55rem .65rem", borderRadius: ".6rem", background: "rgba(128,128,128,.12)", overflowX: "auto", whiteSpace: "pre-wrap", wordBreak: "break-word", fontFamily: "ui-monospace, monospace" }}>
                {detail}
              </pre>
            </details>
          )}
          <div style={{ display: "flex", gap: ".5rem", marginTop: "1.1rem" }}>
            <button
              type="button"
              onClick={() => location.reload()}
              style={{ flex: 1, padding: ".6rem 1rem", borderRadius: "999px", border: "none", background: "var(--tint, #5a54c8)", color: "#fff", fontWeight: 600, cursor: "pointer" }}
            >
              Перезагрузить
            </button>
            <button
              type="button"
              onClick={() => this.setState({ error: null })}
              style={{ flex: 1, padding: ".6rem 1rem", borderRadius: "999px", border: "1px solid var(--line, #ddd)", background: "transparent", color: "var(--ink, #26241f)", fontWeight: 600, cursor: "pointer" }}
            >
              Попробовать снова
            </button>
          </div>
        </div>
      </div>
    );
  }
}
