import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { initTheme } from "./design/theme";
import "./lib/appPrefs";
import "./lib/resilience";
import { AuthProvider } from "./lib/auth/AuthContext";
import { ErrorBoundary } from "./design/ui/ErrorBoundary";
import App from "./App";

initTheme();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <AuthProvider>
        <App />
      </AuthProvider>
    </ErrorBoundary>
  </StrictMode>
);

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {
      /* SW недоступен (нет https или файл не отдаётся) — приложение работает и без него */
    });
  });
}
