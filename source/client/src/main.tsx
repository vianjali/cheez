import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./theme.css";

// Capture Chrome's install prompt early (it can fire before React mounts);
// the Home screen's Install button picks it up from here.
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  (window as unknown as { __chesszInstallPrompt?: Event }).__chesszInstallPrompt =
    event;
});

// PWA service worker: relative to the page, so scope stays /cheez/ on
// vianjali.in (and ./ locally). Skipped on file:// where SWs cannot run.
if ("serviceWorker" in navigator && /^https?:$/.test(window.location.protocol)) {
  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register(new URL("sw.js", document.baseURI))
      .catch(() => {
        /* offline support is a bonus; the game must still load */
      });
  });
}

const queryClient = new QueryClient();
const rootEl = document.querySelector<HTMLElement>("[data-generated-space-root]");
if (!rootEl) throw new Error("missing root element");

createRoot(rootEl).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <div style={{ minHeight: "100dvh", background: "#0a0d16" }}>
        <App />
      </div>
    </QueryClientProvider>
  </StrictMode>,
);
