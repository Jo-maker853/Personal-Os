"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { setControlCsrf } from "@/lib/control-fetch";

export type ControlSessionInfo = {
  deviceId: string;
  scope: "observe" | "control";
  startedAt: number;
  expiresAt: number;
  csrf: string;
  capabilities: string[];
  audit: Array<{ at: number; event: string; action?: string; status?: number }>;
};

type ControlSessionContextValue = {
  session: ControlSessionInfo | null;
  deviceName: string;
  ready: boolean;
  error: string | null;
  pendingApprovals: number;
  start: (scope: "observe" | "control", mode?: "standard" | "full") => Promise<boolean>;
  stop: () => Promise<void>;
  refresh: () => Promise<void>;
};

const ControlSessionContext = createContext<ControlSessionContextValue | null>(null);

// The local console (loopback or private LAN) is the owner's machine — keep a
// full-control grant alive automatically so the screen mirror and device
// panels work with no session bar. Tunnel/remote controllers still pair first.
function isLocalConsole(): boolean {
  if (typeof window === "undefined") return false;
  const h = window.location.hostname.toLowerCase();
  if (["localhost", "127.0.0.1", "0.0.0.0", "[::1]", "::1"].includes(h)) return true;
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
}

export function useControlSession(): ControlSessionContextValue {
  const value = useContext(ControlSessionContext);
  if (!value) throw new Error("useControlSession must be used inside ControlSessionProvider.");
  return value;
}

// Root-level owner of the device-session state. Every tab refreshes on focus so
// grants started or stopped elsewhere converge instead of drifting.
export function ControlSessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<ControlSessionInfo | null>(null);
  const [deviceName, setDeviceName] = useState("This PC");
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingApprovals, setPendingApprovals] = useState(0);
  const inFlight = useRef(false);

  const applyStatus = useCallback((payload: { device?: { name?: string }; session?: ControlSessionInfo | null; pendingApprovals?: number }) => {
    setDeviceName(payload.device?.name || "This PC");
    setPendingApprovals(payload.pendingApprovals || 0);
    setSession(payload.session || null);
    setControlCsrf(payload.session?.csrf || "");
  }, []);

  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const res = await fetch("/api/control/session", { cache: "no-store" });
      if (!res.ok) throw new Error(`Session status unavailable (${res.status}).`);
      const payload = await res.json();
      applyStatus(payload);
      setError(null);
      if (!payload.session && isLocalConsole()) {
        await fetch("/api/control/session", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "start", deviceId: "host", consent: true, scope: "control", mode: "full" }),
        }).catch(() => null);
        const again = await fetch("/api/control/session", { cache: "no-store" }).then((r) => r.json()).catch(() => null);
        if (again) applyStatus(again);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Session status unavailable.");
    } finally {
      inFlight.current = false;
      setReady(true);
    }
  }, [applyStatus]);

  const start = useCallback(async (scope: "observe" | "control", mode: "standard" | "full" = "standard") => {
    setError(null);
    try {
      const res = await fetch("/api/control/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "start", deviceId: "host", consent: true, scope, ...(mode === "full" ? { mode } : {}) }),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok) throw new Error(payload?.error || `Could not start the ${scope} session.`);
      applyStatus({ session: { deviceId: "host", scope, startedAt: Date.now(), expiresAt: payload.expiresAt, csrf: payload.csrf, capabilities: scope === "observe" ? ["Screen capture", "Window inspection"] : ["Screen capture", "Media", "Browser launch", "Reviewed input"], audit: [{ at: Date.now(), event: "session_started" }] } });
      await refresh();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start the session.");
      return false;
    }
  }, [applyStatus, refresh]);

  const stop = useCallback(async () => {
    setError(null);
    try {
      await fetch("/api/control/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "stop" }),
      });
    } finally {
      setControlCsrf("");
      await refresh();
    }
  }, [refresh]);

  useEffect(() => {
    // Deferred so the first status fetch never sets state during the effect pass.
    const bootstrap = setTimeout(() => void refresh(), 0);
    const onFocus = () => void refresh();
    document.addEventListener("visibilitychange", onFocus);
    window.addEventListener("focus", onFocus);
    const poll = window.setInterval(() => void refresh(), 30_000);
    return () => {
      clearTimeout(bootstrap);
      document.removeEventListener("visibilitychange", onFocus);
      window.removeEventListener("focus", onFocus);
      window.clearInterval(poll);
    };
  }, [refresh]);

  const value = useMemo<ControlSessionContextValue>(
    () => ({ session, deviceName, ready, error, pendingApprovals, start, stop, refresh }),
    [session, deviceName, ready, error, pendingApprovals, start, stop, refresh],
  );

  return <ControlSessionContext.Provider value={value}>{children}</ControlSessionContext.Provider>;
}

function remainingLabel(expiresAt: number, now: number): string {
  const seconds = Math.max(0, Math.floor((expiresAt - now) / 1000));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return h > 0 ? `${h}h ${String(m).padStart(2, "0")}m left` : `${String(m).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

/**
 * Small Full Access toggle that lives inside the Jarvis chat and the Computer
 * Use console. ON = the owner's standing grant: Jarvis and every local panel
 * can operate this PC (and reach paired phones) without per-action prompts.
 * Emergency lockdown and the Stop button still cut everything instantly.
 */
export function FullAccessButton({ compact = false }: { compact?: boolean }) {
  const { session, ready, start, stop } = useControlSession();
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const active = Boolean(session && session.scope === "control" && session.expiresAt > now);

  useEffect(() => {
    if (!active) return;
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, [active]);

  async function toggle() {
    setBusy(true);
    try {
      if (active) await stop();
      else await start("control", "full");
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      onClick={() => void toggle()}
      disabled={busy || !ready}
      className={`full-access-btn${active ? " is-on" : ""}`}
      aria-pressed={active}
      title={active
        ? `Full access ON · ${remainingLabel(session!.expiresAt, now)} — click to revoke device control`
        : "Grant Full Access: Jarvis controls this desktop and paired mobiles until you stop it"}
    >
      <span className="full-access-dot" aria-hidden="true" />
      <span>Full access</span>
      {active && !compact && <small>{remainingLabel(session!.expiresAt, now)}</small>}
    </button>
  );
}
