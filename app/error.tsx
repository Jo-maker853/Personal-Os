"use client";

import { useEffect, useState } from "react";
import { RefreshCw, Home, ChevronDown, ChevronUp } from "lucide-react";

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

export default function GlobalErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  // Stale chunks after a rebuild self-heal via a silent reload; render nothing
  // so no error dialog flashes while the page refreshes.
  const chunkError = isChunkLoadError(error);
  const [reloadStalled, setReloadStalled] = useState(false);
  const [showDetails, setShowDetails] = useState(false);

  useEffect(() => {
    console.error("[Agentic OS] Error boundary caught error:", error);
    try {
      fetch("/api/client-error", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: error?.message || "Unknown error",
          stack: error?.stack || "",
          digest: error?.digest || "",
          name: error?.name || "",
          url: typeof window !== "undefined" ? window.location.href : "",
          userAgent: typeof navigator !== "undefined" ? navigator.userAgent : "",
        }),
      }).catch(() => {});
    } catch {}

    if (chunkError) {
      // Reload once; if the same chunk error returns within the guard window
      // (e.g. the server is down), stop looping and surface the fallback.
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

  if (chunkError && !reloadStalled) return null;

  return (
    <div
      style={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "#080c14",
        color: "#f8fafc",
        fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
        padding: "16px",
      }}
    >
      <div
        style={{
          maxWidth: "420px",
          width: "100%",
          background: "linear-gradient(135deg, #0e1726 0%, #0b1120 100%)",
          border: "1px solid rgba(56, 189, 248, 0.2)",
          borderRadius: "12px",
          padding: "22px 18px",
          textAlign: "center",
          boxShadow: "0 25px 50px -12px rgba(0, 0, 0, 0.8)",
        }}
      >
        <h2 style={{ fontSize: "15px", fontWeight: 600, margin: "0 0 6px 0", color: "#e2e8f0" }}>
          {chunkError ? "The interface could not refresh automatically." : "Something went wrong on this page."}
        </h2>
        <p style={{ fontSize: "12px", color: "#94a3b8", margin: "0 0 14px 0", lineHeight: 1.5 }}>
          {chunkError
            ? "A rebuilt interface could not be reloaded. Check that the server is running, then reload."
            : "Reload the page to resume your session with synchronized state."}
        </p>

        {error?.message && (
          <div
            style={{
              background: "rgba(239, 68, 68, 0.06)",
              border: "1px solid rgba(239, 68, 68, 0.15)",
              borderRadius: "8px",
              padding: "8px 10px",
              marginBottom: "14px",
              textAlign: "left",
              fontSize: "11px",
              color: "#fca5a5",
              wordBreak: "break-word",
            }}
          >
            {error.message}
            {error.stack && (
              <div>
                <button
                  type="button"
                  onClick={() => setShowDetails((p) => !p)}
                  style={{
                    background: "transparent",
                    border: "none",
                    color: "#38bdf8",
                    fontSize: "10px",
                    cursor: "pointer",
                    padding: 0,
                    marginTop: "4px",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "3px",
                  }}
                >
                  {showDetails ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
                  <span>{showDetails ? "Hide stack" : "View stack trace"}</span>
                </button>
                {showDetails && (
                  <pre
                    style={{
                      marginTop: "6px",
                      fontSize: "9px",
                      color: "#94a3b8",
                      overflowX: "auto",
                      maxHeight: "120px",
                      whiteSpace: "pre-wrap",
                    }}
                  >
                    {error.stack}
                  </pre>
                )}
              </div>
            )}
          </div>
        )}

        <div style={{ display: "flex", gap: "10px", justifyContent: "center", flexWrap: "wrap" }}>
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
              padding: "8px 16px",
              background: "linear-gradient(135deg, #38bdf8 0%, #2563eb 100%)",
              color: "#ffffff",
              border: "none",
              borderRadius: "8px",
              fontWeight: 600,
              fontSize: "12.5px",
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
            }}
          >
            <RefreshCw size={14} /> Reload
          </button>
          <button
            type="button"
            onClick={() => {
              try {
                localStorage.removeItem("control-center-sidebar-collapsed");
                window.location.href = "/?tab=today";
              } catch {
                reset();
              }
            }}
            style={{
              padding: "8px 16px",
              background: "rgba(255, 255, 255, 0.06)",
              color: "#cbd5e1",
              border: "1px solid rgba(255, 255, 255, 0.12)",
              borderRadius: "8px",
              fontWeight: 600,
              fontSize: "12.5px",
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
            }}
          >
            <Home size={14} /> Return to Home
          </button>
        </div>
      </div>
    </div>
  );
}
