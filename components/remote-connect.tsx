"use client";

// Remote Connect — the whole desktop Remote tab, reduced to what pairing needs:
// one PERMANENT URL, one static QR, one live pairing PIN. The URL never changes
// (only the LAN IP of the host can move it), so the phone bookmarks it once and
// keeps working. Scanning opens /remote on the phone; the operator enters the
// rotating PIN once and the controller stays paired from then on.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Copy, Check, QrCode, RefreshCw, Smartphone, Globe, Loader2 } from "lucide-react";
import { generateQrSvg } from "@/lib/qr-code";

type PairingData = { pairingId: string; rawToken: string; pin: string; expiresAt: number };
type TunnelStatus = { state?: string; publicUrl?: string | null; bootstrapUrl?: string | null; tokenExpiresAt?: number | null };

export function RemoteConnect() {
  const [lanIp, setLanIp] = useState<string>("");
  const [port, setPort] = useState("3000");
  const [pairing, setPairing] = useState<PairingData | null>(null);
  const [tunnel, setTunnel] = useState<TunnelStatus>({});
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  const tunnelReady = tunnel.state === "READY" && Boolean(tunnel.publicUrl);
  const pairingActive = Boolean(pairing && pairing.expiresAt > Date.now());

  // The connect URL is permanent: no pairing tokens, no expiring query params.
  // It only ever changes if the host's LAN IP changes.
  const connectUrl = useMemo(() => {
    const base = `http://${lanIp || "localhost"}:${port}`;
    return `${base}/remote`;
  }, [lanIp, port]);

  const qrSvg = useMemo(() => (connectUrl ? generateQrSvg(connectUrl, 6) : ""), [connectUrl]);

  const pairNow = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/remote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "pair_init", role: "computer-control" }),
      });
      const data = await res.json().catch(() => null);
      if (data?.ok && data.pairingId && data.rawToken) {
        setPairing({ pairingId: String(data.pairingId), rawToken: String(data.rawToken), pin: String(data.pin || ""), expiresAt: Number(data.expiresAt) || 0 });
      } else {
        setError(data?.error || "Could not start pairing. Try again.");
      }
    } catch {
      setError("Could not reach the pairing service.");
    } finally {
      setBusy(false);
      inFlight.current = false;
    }
  }, []);

  useEffect(() => {
    setPort(window.location.port || "3000");
    fetch("/api/remote")
      .then((r) => r.json())
      .then((d) => {
        if (d?.lanIp && d.lanIp !== "127.0.0.1") setLanIp(String(d.lanIp));
      })
      .catch(() => null);
    void pairNow();
    const tunnelPoll = window.setInterval(() => {
      fetch("/api/tunnel/status")
        .then((r) => r.json())
        .then((d) => setTunnel(d ?? {}))
        .catch(() => null);
    }, 3000);
    return () => window.clearInterval(tunnelPoll);
  }, [pairNow]);

  // The PIN itself is short-lived server-side (by design), so renew it silently
  // before expiry — the code on screen is always valid without user action.
  useEffect(() => {
    const check = window.setInterval(() => {
      if (!pairing || pairing.expiresAt - Date.now() < 30_000) void pairNow();
    }, 5000);
    return () => window.clearInterval(check);
  }, [pairing, pairNow]);

  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(connectUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {}
  };

  async function tunnelAction(action: "start" | "stop") {
    setBusy(true);
    try {
      const res = await fetch("/api/tunnel/toggle", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) });
      if (res.ok) setTunnel((await res.json()) ?? {});
    } catch {}
    setBusy(false);
  }

  return (
    <div className="remote-connect hud-panel" style={{ padding: "26px 28px", maxWidth: 720, margin: "0 auto" }}>
      <div className="remote-connect-head" style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 6 }}>
        <span className="remote-connect-icon" aria-hidden="true">
          <Smartphone size={18} />
        </span>
        <div>
          <h2 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: "var(--ink)" }}>Phone Link</h2>
          <p style={{ margin: 0, fontSize: 12, color: "var(--muted)" }}>
            Open this URL on your phone once, enter the PIN, and the phone stays paired.
          </p>
        </div>
        <span className="stat-chip" style={{ marginLeft: "auto" }}>
          <span className="remote-connect-dot" aria-hidden="true" />
          {pairingActive ? "Ready to pair" : tunnelReady ? "Tunnel live" : "Waiting"}
        </span>
      </div>

      <div className="remote-connect-grid" style={{ display: "grid", gridTemplateColumns: "auto minmax(0, 1fr)", gap: 22, alignItems: "center", marginTop: 18 }}>
        <div
          className="remote-connect-qr"
          aria-label="Scan to open the remote app on your phone"
          dangerouslySetInnerHTML={{ __html: qrSvg }}
          style={{ width: 190, height: 190, padding: 10, background: "#fff", borderRadius: 14, boxShadow: "0 0 26px rgba(69,214,255,0.25)" }}
        />
        <div style={{ display: "flex", flexDirection: "column", gap: 12, minWidth: 0 }}>
          <div>
            <div className="remote-connect-label">Permanent Remote URL</div>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <code className="remote-connect-url">{connectUrl}</code>
              <button type="button" className="button button-ghost" style={{ minHeight: 34, padding: "0 12px" }} onClick={() => void copyUrl()} title="Copy URL">
                {copied ? <Check size={14} /> : <Copy size={14} />}
              </button>
            </div>
          </div>
          <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
            <div>
              <div className="remote-connect-label">Pairing PIN</div>
              <span className="remote-connect-pin" aria-label={`Pairing PIN ${pairing?.pin ?? ""}`}>
                {pairing?.pin ? pairing.pin.replace(/(\d{3})(\d{3})/, "$1 $2") : "······"}
              </span>
            </div>
            <button type="button" className="button button-primary" style={{ marginTop: 16 }} onClick={() => void pairNow()} disabled={busy} title="Generate a fresh PIN">
              {busy ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
              New PIN
            </button>
          </div>
          {error && <p className="remote-action-error" role="alert" style={{ borderRadius: 8 }}>{error}</p>}
        </div>
      </div>

      <details className="remote-connect-advanced" style={{ marginTop: 20, fontSize: 12, color: "var(--muted)" }}>
        <summary style={{ cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 6 }}>
          <Globe size={13} /> Away from home? Use the internet tunnel
        </summary>
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginTop: 12 }}>
          <span className="stat-chip">Tunnel: {tunnelReady ? "Live" : tunnel.state === "STARTING" ? "Starting…" : "Off"}</span>
          {tunnelReady ? (
            <button type="button" className="button button-ghost" onClick={() => void tunnelAction("stop")} disabled={busy}>Stop tunnel</button>
          ) : (
            <button type="button" className="button button-primary" onClick={() => void tunnelAction("start")} disabled={busy || tunnel.state === "STARTING"}>
              <Globe size={14} /> Start tunnel
            </button>
          )}
          {tunnelReady && tunnel.publicUrl && <code className="remote-connect-url" style={{ fontSize: 11 }}>{tunnel.publicUrl}</code>}
        </div>
        <p style={{ margin: "10px 0 0", fontSize: 11.5, lineHeight: 1.6 }}>
          Cloudflare quick tunnels get a new public address every start, so that link changes — the QR above stays your permanent home address. Pair once on the tunnel and the phone keeps its session.
        </p>
      </details>

      <p className="remote-connect-hint" style={{ margin: "16px 0 0", fontSize: 11.5, color: "var(--faint)", display: "flex", alignItems: "center", gap: 6 }}>
        <QrCode size={13} /> Phone and PC must share Wi-Fi for this URL; the PIN renews itself automatically. Every action from the phone is logged and reversible.
      </p>
    </div>
  );
}
