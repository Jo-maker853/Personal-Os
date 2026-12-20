"use client";

import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";

const RELOAD_GUARD_KEY = "agentic_chunk_reload_at";
const RELOAD_GUARD_MS = 10_000;

function isChunkLoadError(error: Error | undefined) {
  const text = `${error?.name || ""} ${error?.message || ""}`;
  return (
    text.includes("ChunkLoadError") ||
    text.includes("Loading chunk") ||
    text.includes("Failed to load chunk") ||
    text.includes("Failed to fetch dynamically imported module")
  );
}

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  // Stale chunks after a rebuild self-heal via a silent reload; render nothing
  // so no error screen flashes while the page refreshes.
  const chunkError = isChunkLoadError(error);
  const [reloadStalled, setReloadStalled] = useState(false);

  useEffect(() => {
    console.error("[Agentic OS] Global error:", error);
    if (chunkError) {
      let lastReload = 0;
      try {
        lastReload = Number(sessionStorage.getItem(RELOAD_GUARD_KEY) || 0);
      } catch {}
      if (Date.now() - lastReload > RELOAD_GUARD_MS) {
        try {
          sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()));
          window.location.reload();
          return;
        } catch {}
      }
      setReloadStalled(true);
    }
  }, [error, chunkError]);

  if (chunkError && !reloadStalled) {
    return (
      <html lang="en" data-theme="dark">
        <body style={{ margin: 0, background: "#080c14" }} />
      </html>
    );
  }

  return (
    <html lang="en" data-theme="dark">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#080c14",
          color: "#f8fafc",
          fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
          padding: "20px",
        }}
      >
        <div
          style={{
            maxWidth: "420px",
            width: "100%",
            background: "linear-gradient(135deg, #0e1726 0%, #0b1120 100%)",
            border: "1px solid rgba(56, 189, 248, 0.2)",
            borderRadius: "12px",
            padding: "24px 20px",
            textAlign: "center",
            boxShadow: "0 25px 50px -12px rgba(0, 0, 0, 0.8)",
          }}
        >
          <h2 style={{ fontSize: "15px", fontWeight: 600, margin: "0 0 8px 0", color: "#e2e8f0" }}>
            Something went wrong. Reload to resume your session.
          </h2>
          <button
            type="button"
            onClick={() => {
              try {
                window.location.reload();
              } catch {
                reset();
              }
            }}
            style={{
              padding: "9px 18px",
              background: "linear-gradient(135deg, #38bdf8 0%, #2563eb 100%)",
              color: "#ffffff",
              border: "none",
              borderRadius: "8px",
              fontWeight: 600,
              fontSize: "12.5px",
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: "8px",
            }}
          >
            <RefreshCw size={14} /> Reload
          </button>
        </div>
      </body>
    </html>
  );
}
