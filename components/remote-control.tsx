"use client";
import { controlFetch, setControlCsrf } from "@/lib/control-fetch";
import Link from "next/link";

import React, { useState, useEffect, useRef, useMemo } from "react";
import { generateQrSvg } from "@/lib/qr-code";
import { copyToClipboard } from "@/lib/clipboard";
import {
  Smartphone,
  MousePointer,
  Wifi,
  QrCode,
  Copy,
  Check,
  Volume2,
  VolumeX,
  Play,
  Pause,
  SkipForward,
  SkipBack,
  Camera,
  Send,
  Loader2,
  ExternalLink,
  Sparkles,
  RefreshCw,
  AppWindow,
  LayoutDashboard,
  Briefcase,
  Bot,
  MonitorPlay,
  KeyRound,
  FileText,
  ListTodo,
  Radio,
  Mic,
  MicOff,
  Search,
  Globe,
  Plus,
  CheckCircle2,
  Sliders,
  Maximize2,
  Shield,
  ShieldCheck,
  ShieldAlert,
  Power,
  Cloud,
  AlertTriangle,
} from "lucide-react";
import type { ContentOsState } from "@/lib/content-os-store";

type BriefItem = { title: string; source?: string; kind?: string; summary?: string };
type MobileSpeechRecognition = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onstart: (() => void) | null;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};
type MobileSpeechWindow = Window & { SpeechRecognition?: new () => MobileSpeechRecognition; webkitSpeechRecognition?: new () => MobileSpeechRecognition };

export function RemoteControl({ isStandalone = false }: { isStandalone?: boolean }) {
  const [localIp, setLocalIp] = useState("127.0.0.1");
  const [port, setPort] = useState("3000");
  const [pairingPin, setPairingPin] = useState("");
  const [loopbackController, setLoopbackController] = useState(true);
  const [controllerOrigin, setControllerOrigin] = useState("");
  const [pairingData, setPairingData] = useState<{
    pairingId: string;
    rawToken: string;
    pin: string;
    expiresAt: number;
  } | null>(null);
  const [sessionToken, setSessionToken] = useState<string>(() => {
    if (typeof window !== "undefined") {
      return localStorage.getItem("agentic_session_token") || "";
    }
    return "";
  });
  const [csrfToken, setCsrfToken] = useState<string>(() => {
    if (typeof window !== "undefined") {
      return localStorage.getItem("agentic_csrf_token") || "";
    }
    return "";
  });
  const [isPaired, setIsPaired] = useState<boolean>(!isStandalone);
  const [pinInput, setPinInput] = useState<string>("");
  const [isPairingPin, setIsPairingPin] = useState<boolean>(false);
  const [pinError, setPinError] = useState<string>("");
  const [copied, setCopied] = useState(false);
  const [copiedWorking, setCopiedWorking] = useState(false);
  const [showQrModal, setShowQrModal] = useState(false);
  const [isEditingIp, setIsEditingIp] = useState(false);
  const [customIpInput, setCustomIpInput] = useState("127.0.0.1");
  const [customPortInput, setCustomPortInput] = useState("3000");
  const [networkType, setNetworkType] = useState<"lan" | "tunnel">("lan");

  // Cloudflare Quick Tunnel Remote Access Subsystem
  const [tunnelStatus, setTunnelStatus] = useState<{
    state: "STOPPED" | "STARTING" | "READY" | "FAILED" | "TERMINATING";
    publicUrl: string | null;
    publicHost: string | null;
    bootstrapUrl: string | null;
    tokenExpiresAt: number | null;
    tokenTtlRemainingMs: number | null;
    isClaimed: boolean;
    activeSessionsCount: number;
    pid: number | null;
    uptimeSeconds: number | null;
    lastError: string | null;
  }>({
    state: "STOPPED",
    publicUrl: null,
    publicHost: null,
    bootstrapUrl: null,
    tokenExpiresAt: null,
    tokenTtlRemainingMs: null,
    isClaimed: false,
    activeSessionsCount: 0,
    pid: null,
    uptimeSeconds: null,
    lastError: null,
  });
  const [tunnelLoading, setTunnelLoading] = useState(false);
  const [copiedTunnelUrl, setCopiedTunnelUrl] = useState(false);
  const [now, setNow] = useState<number>(() => Date.now());

  // Active mobile tab: "agenda" | "work" | "jarvis" | "computer" | "trackpad"
  const [mobileTab, setMobileTab] = useState<"agenda" | "work" | "jarvis" | "computer" | "trackpad">("trackpad");

  // Telemetry state
  const [telemetry, setTelemetry] = useState<{ cpu: number | null; ram: number | null; window: string }>({
    cpu: null,
    ram: null,
    window: "",
  });

  // Daily Brief & Agenda State
  const [briefItems, setBriefItems] = useState<BriefItem[]>([]);
  const [loadingBrief, setLoadingBrief] = useState(false);

  // Work & Content OS State
  const [workData, setWorkData] = useState<ContentOsState | null>(null);
  const [workLoading, setWorkLoading] = useState(false);
  const [mobileResearchQuery, setMobileResearchQuery] = useState("");
  const [mobileTaskInput, setMobileTaskInput] = useState("");

  // Jarvis Assistant State
  const [jarvisCommand, setJarvisCommand] = useState("");
  const [jarvisResponse, setJarvisResponse] = useState<string>("");
  const [isSendingJarvis, setIsSendingJarvis] = useState(false);
  const [isListeningJarvis, setIsListeningJarvis] = useState(false);
  const voiceRecognitionRef = useRef<MobileSpeechRecognition | null>(null);
  const [jarvisChatHistory, setJarvisChatHistory] = useState<Array<{ role: "user" | "assistant"; text: string }>>([
    { role: "assistant", text: "J.A.R.V.I.S. connected to mobile interface. Speak or type instructions." },
  ]);

  // Computer Use & Screen State
  const [screenPreviewUrl, setScreenPreviewUrl] = useState<string | null>(null);
  const [isLoadingScreen, setIsLoadingScreen] = useState(false);
  const [autoRefreshScreen, setAutoRefreshScreen] = useState(false);
  const [textToSendToPc, setTextToSendToPc] = useState("");
  const [touchRipples, setTouchRipples] = useState<Array<{ x: number; y: number; id: number }>>([]);
  const [, setIsSpeakingVoice] = useState(false);
  const [clickMode, setClickMode] = useState<"single" | "double" | "right">("single");
  const screenImgRef = useRef<HTMLImageElement | null>(null);

  // Touchpad state
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const lastTouchRef = useRef<{ x: number; y: number } | null>(null);
  const motionDeltaRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });
  const motionInFlightRef = useRef(false);

  // Vibration feedback helper
  const triggerHaptic = () => {
    if (typeof window !== "undefined" && "vibrate" in navigator) {
      try {
        navigator.vibrate(12);
      } catch {}
    }
  };

  const [controlError, setControlError] = useState("");

  // Helper to build headers with Authorization Bearer and Anti-CSRF
  const getAuthHeaders = (): Record<string, string> => {
    const token = sessionToken || (typeof localStorage !== "undefined" ? localStorage.getItem("agentic_session_token") : "") || "";
    const csrf = csrfToken || (typeof localStorage !== "undefined" ? localStorage.getItem("agentic_csrf_token") : "") || "";
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
    }
    if (csrf) {
      headers["x-csrf-token"] = csrf;
      headers["x-control-csrf"] = csrf;
    }
    return headers;
  };

  const handleSavePairingCredentials = (data: { sessionToken?: string; csrfToken?: string; pin?: string }) => {
    setIsPaired(true);
    if (data.pin) setPairingPin(data.pin);
    if (data.sessionToken) {
      setSessionToken(data.sessionToken);
      if (typeof localStorage !== "undefined") {
        localStorage.setItem("agentic_session_token", data.sessionToken);
        localStorage.setItem("agentic_paired", "true");
      }
    }
    if (data.csrfToken) {
      setCsrfToken(data.csrfToken);
      setControlCsrf(data.csrfToken);
      if (typeof localStorage !== "undefined") {
        localStorage.setItem("agentic_csrf_token", data.csrfToken);
      }
      if (typeof document !== "undefined") {
        document.cookie = `agentic_csrf=${encodeURIComponent(data.csrfToken)}; Path=/; SameSite=Strict`;
      }
    }
  };

  const handleUnpair = () => {
    triggerHaptic();
    setIsPaired(false);
    setSessionToken("");
    setCsrfToken("");
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem("agentic_session_token");
      localStorage.removeItem("agentic_csrf_token");
      localStorage.removeItem("agentic_paired");
    }
    if (typeof document !== "undefined") {
      document.cookie = "agentic_csrf=; Path=/; Max-Age=0";
    }
  };
  // Latest-ref so polling intervals always see the current unpair logic.
  const unpairRef = useRef(handleUnpair);
  useEffect(() => {
    unpairRef.current = handleUnpair;
  });
  // Guards for the screen-capture poll: one request in flight, newest wins.
  const screenSnapInFlightRef = useRef(false);
  const screenSnapSeqRef = useRef(0);
  const lastScreenTouchAtRef = useRef(0);
  const mobileTaskBusyRef = useRef(false);
  const mobileResearchBusyRef = useRef(false);
  const jarvisAbortRef = useRef<AbortController | null>(null);
  useEffect(() => () => jarvisAbortRef.current?.abort(), []);

  // Shared mobile quick-task submission: only clears the input on success.
  const submitMobileTask = async (): Promise<boolean> => {
    const title = mobileTaskInput.trim();
    if (!title || mobileTaskBusyRef.current) return false;
    mobileTaskBusyRef.current = true;
    try {
      const res = await fetch("/api/work", {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify({ action: "add_task", title }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setControlError(typeof data.error === "string" ? data.error : "Task could not be saved.");
        return false;
      }
      setMobileTaskInput("");
      setControlError("");
      return true;
    } catch {
      setControlError("Could not reach the workspace to save the task.");
      return false;
    } finally {
      mobileTaskBusyRef.current = false;
    }
  };

  // Fetch pairing challenge and local IP from /api/remote
  const fetchPairingChallenge = async () => {
    try {
      const res = await fetch("/api/remote", {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify({ action: "pair_init", role: "computer-control" }),
      });
      const data = await res.json().catch(() => ({}));
      if (data && data.ok) {
        setControlError("");
        if (data.pin) setPairingPin(data.pin);
        if (data.lanIp && data.lanIp !== "127.0.0.1" && data.lanIp !== "localhost" && data.lanIp !== "::1") {
          setLocalIp(data.lanIp);
          setCustomIpInput(data.lanIp);
        }
        if (data.port) {
          setPort(data.port);
          setCustomPortInput(data.port);
        }
        setPairingData({
          pairingId: data.pairingId,
          rawToken: data.rawToken,
          pin: data.pin,
          expiresAt: Number(data.expiresAt) || 0,
        });
      } else {
        setControlError(data?.error || "Pairing challenge could not be created.");
      }
    } catch { setControlError("Pairing challenge could not be created. Check the host connection."); }
  };

  // Sync hostname & port and fetch telemetry
  useEffect(() => {
    if (typeof window !== "undefined") {
      const detectedPort = window.location.port || "3000";
      // Browser location is available only after hydration.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setLoopbackController(["localhost", "127.0.0.1", "::1", "[::1]"].includes(window.location.hostname));
      setControllerOrigin(window.location.origin);
      setPort(detectedPort);
      setCustomPortInput(detectedPort);
      if (window.location.hostname && window.location.hostname !== "localhost" && window.location.hostname !== "127.0.0.1" && window.location.hostname !== "::1") {
        setLocalIp(window.location.hostname);
        setCustomIpInput(window.location.hostname);
      }
    }

    // Fetch initial LAN IP and auth state from /api/remote
    const fetchRemoteInfo = async () => {
      try {
        const token = typeof localStorage !== "undefined" ? localStorage.getItem("agentic_session_token") : null;
        const res = await fetch("/api/remote", {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        const data = await res.json().catch(() => ({}));
        if (data) {
          if (data.lanIp && data.lanIp !== "127.0.0.1" && data.lanIp !== "localhost" && data.lanIp !== "::1") {
            setLocalIp(data.lanIp);
            setCustomIpInput(data.lanIp);
          }
          if (data.authenticated) {
            setIsPaired(true);
          } else if (isStandalone) {
            setIsPaired(false);
          }
          if (data.snapshot) {
            setTelemetry({
              cpu: data.snapshot.cpuLoad ?? null,
              ram: data.snapshot.memoryFreeGb ?? null,
              window: data.snapshot.foregroundTitle ?? "",
            });
          }
        }
      } catch {}
    };
    void fetchRemoteInfo();

    const fetchTelemetry = async () => {
      try {
        const token = typeof localStorage !== "undefined" ? localStorage.getItem("agentic_session_token") : null;
        const res = await fetch("/api/remote", {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (res.status === 401) {
          // Session is gone (expired/revoked): stop polling a dead session.
          unpairRef.current?.();
          return;
        }
        if (!res.ok) return;
        const data = await res.json().catch(() => ({}));
        if (data && data.snapshot) {
          setTelemetry({
            cpu: data.snapshot.cpuLoad ?? null,
            ram: data.snapshot.memoryFreeGb ?? null,
            window: data.snapshot.foregroundTitle ?? "",
          });
        }
      } catch {}
    };

    const interval = setInterval(fetchTelemetry, 5000);
    return () => clearInterval(interval);
  }, [isStandalone]);

  // Mobile: Auto-consume pairing credentials if present in URL
  useEffect(() => {
    if (typeof window === "undefined") return;
    const search = new URLSearchParams(window.location.search);
    const pid = search.get("pid");
    const tok = search.get("tok");
    const pin = search.get("pin");

    if (pid && tok) {
      const autoConsume = async () => {
        try {
          // /api/remote/pair is the proxy-exempt pairing exchange: an unpaired
          // phone has no session yet, so the session-gated /api/remote would 401.
          const res = await fetch("/api/remote/pair", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "pair_consume",
              pairingId: pid,
              rawToken: tok,
              pin: pin || undefined,
              deviceName: /iPhone|iPad/i.test(navigator.userAgent)
                ? "Apple Mobile"
                : /Android/i.test(navigator.userAgent)
                ? "Android Mobile"
                : "Mobile Browser",
            }),
          });
          const data = await res.json().catch(() => ({}));
          if (data && data.ok) {
            handleSavePairingCredentials({ ...data, pin: pin || undefined });
            window.history.replaceState({}, document.title, window.location.pathname);
          }
        } catch {}
      };
      void autoConsume();
    }
  }, []);

  // Manual PIN pairing handler for mobile
  const handlePinSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const pin = pinInput.trim();
    if (!pin) return;
    setIsPairingPin(true);
    setPinError("");
    try {
      // Pairing exchange must be reachable before any session exists.
      const res = await fetch("/api/remote/pair", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "pair_by_pin",
          pin,
          deviceName: /iPhone|iPad/i.test(navigator.userAgent)
            ? "Apple Mobile"
            : /Android/i.test(navigator.userAgent)
            ? "Android Mobile"
            : "Mobile Browser",
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (data && data.ok) {
        handleSavePairingCredentials({ ...data, pin });
        setPinInput("");
      } else {
        setPinError(data.error || "Invalid PIN. Check your PC screen.");
      }
    } catch {
      setPinError("Could not reach host PC. Ensure your phone is on the same Wi-Fi.");
    } finally {
      setIsPairingPin(false);
    }
  };

  // Fetch Brief data for mobile agenda tab
  const fetchBrief = async () => {
    setLoadingBrief(true);
    try {
      const res = await fetch("/api/brief", { headers: getAuthHeaders() });
      const data = await res.json().catch(() => ({}));
      if (data && Array.isArray(data.items)) {
        setBriefItems(data.items.filter((item: unknown): item is BriefItem => Boolean(item && typeof item === "object" && typeof (item as BriefItem).title === "string")).slice(0, 50));
      }
    } catch {}
    setLoadingBrief(false);
  };

  // Fetch Work & Content OS state for mobile work tab
  const fetchWorkState = async () => {
    setWorkLoading(true);
    try {
      const res = await fetch("/api/work", { headers: getAuthHeaders() });
      const data = await res.json().catch(() => null);
      if (data) {
        setWorkData(data);
      }
    } catch {}
    setWorkLoading(false);
  };

  useEffect(() => {
    if (mobileTab === "agenda") {
      // Refresh this external source when the selected tab changes.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      void fetchBrief();
    } else if (mobileTab === "work") {
      void fetchWorkState();
    }
  }, [mobileTab]);

  // URL routing calculations
  const [qrTarget, setQrTarget] = useState<"desktop" | "remote">("remote");
  const targetPath = qrTarget === "desktop" ? "/" : "/remote";
  const hasActiveTunnel = tunnelStatus.state === "READY" && !!tunnelStatus.publicUrl;
  const isTunnelSelected = networkType === "tunnel" && hasActiveTunnel;
  const canShareMobileUrl = isTunnelSelected || (!loopbackController && controllerOrigin.startsWith("https://"));
  const pairingActive = Boolean(pairingData && pairingData.expiresAt > now);

  const directMobileUrl = isTunnelSelected && tunnelStatus.publicUrl
    ? `${tunnelStatus.publicUrl}${targetPath}`
    : controllerOrigin.startsWith("https://") && !loopbackController
      ? `${controllerOrigin}${targetPath}`
      : `http://${localIp}:${port}${targetPath}`;

  const activeWorkingUrl = useMemo(() => {
    if (isTunnelSelected && tunnelStatus.bootstrapUrl) {
      return tunnelStatus.bootstrapUrl;
    }
    if (pairingActive && pairingData?.pairingId && pairingData?.rawToken) {
      try {
        const u = new URL(directMobileUrl);
        u.searchParams.set("pid", pairingData.pairingId);
        u.searchParams.set("tok", pairingData.rawToken);
        if (pairingData.pin) u.searchParams.set("pin", pairingData.pin);
        return u.toString();
      } catch {
        return directMobileUrl;
      }
    }
    return directMobileUrl;
  }, [directMobileUrl, pairingData, pairingActive, isTunnelSelected, tunnelStatus.bootstrapUrl, qrTarget]);

  // QR Code ALWAYS encodes a valid HTTP URL that phone camera apps open directly!
  const qrSvg = useMemo(
    () => generateQrSvg(activeWorkingUrl, 5),
    [activeWorkingUrl]
  );

  const copyUrl = async (targetUrl: string = directMobileUrl) => {
    if (!canShareMobileUrl) return;
    triggerHaptic();
    await copyToClipboard(targetUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const copyWorkingUrl = async () => {
    if (!canShareMobileUrl || (!pairingActive && !(isTunnelSelected && tunnelStatus.bootstrapUrl))) return;
    triggerHaptic();
    await copyToClipboard(activeWorkingUrl);
    setCopiedWorking(true);
    setTimeout(() => setCopiedWorking(false), 2000);
  };

  // Fetch tunnel status
  const fetchTunnelStatus = async () => {
    try {
      const res = await fetch("/api/tunnel/status", { headers: getAuthHeaders() });
      if (res.ok) {
        const data = await res.json();
        setTunnelStatus(data);
      }
    } catch {}
  };

  // Tunnel action handler (start, stop, restart, regenerate_token)
  const handleTunnelAction = async (action: "start" | "stop" | "restart" | "regenerate_token") => {
    triggerHaptic();
    setTunnelLoading(true);
    try {
      const res = await fetch("/api/tunnel/toggle", {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify({ action }),
      });
      if (res.ok) {
        const data = await res.json();
        setTunnelStatus(data);
      }
    } catch {}
    setTunnelLoading(false);
  };

  // Poll tunnel status every 3s
  useEffect(() => {
    // Polling starts after mount and follows the connection lifecycle.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void fetchTunnelStatus();
    const interval = setInterval(() => {
      void fetchTunnelStatus();
    }, 3000);
    return () => clearInterval(interval);
  }, []);

  // Periodic ticker for active countdowns (tunnel token + pairing expiry).
  // Ticks whenever any expiry is on screen so "expired" is never frozen.
  useEffect(() => {
    if (!tunnelStatus.tokenExpiresAt && !pairingData) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [tunnelStatus.state, tunnelStatus.tokenExpiresAt, pairingData]);

  const countdownText = useMemo(() => {
    if (!tunnelStatus.tokenExpiresAt || tunnelStatus.state !== "READY") return "";
    const remaining = Math.max(0, tunnelStatus.tokenExpiresAt - now);
    if (remaining <= 0) return "Token expired";
    const minutes = Math.floor(remaining / 60000);
    const seconds = Math.floor((remaining % 60000) / 1000);
    return `Scan within ${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }, [tunnelStatus.tokenExpiresAt, tunnelStatus.state, now]);

  const tunnelQrSvg = useMemo(() => {
    if (tunnelStatus.bootstrapUrl) {
      return generateQrSvg(tunnelStatus.bootstrapUrl, 5);
    }
    return "";
  }, [tunnelStatus.bootstrapUrl]);

  const copyTunnelUrl = async (url: string) => {
    triggerHaptic();
    await copyToClipboard(url);
    setCopiedTunnelUrl(true);
    setTimeout(() => setCopiedTunnelUrl(false), 2000);
  };

  // Core remote action invoker targeting POST /api/remote
  const executeRemoteAction = async (payload: Record<string, unknown>) => {
    const headers = getAuthHeaders();
    const token = sessionToken || (typeof localStorage !== "undefined" ? localStorage.getItem("agentic_session_token") : "") || "";
    const csrf = csrfToken || (typeof localStorage !== "undefined" ? localStorage.getItem("agentic_csrf_token") : "") || "";

    const bodyPayload = {
      // payload carries its own `action` (e.g. "touchpad_move"); it must not
      // clobber the server's top-level system_action discriminator.
      sessionToken: token || undefined,
      csrfToken: csrf || undefined,
      ...payload,
      action: "system_action" as const,
      systemAction: payload.action,
    };

    const response = await fetch("/api/remote", {
      method: "POST",
      headers,
      body: JSON.stringify(bodyPayload),
    });

    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(typeof result.error === "string" ? result.error : result.error?.message || "Device action failed");
    }
    setControlError("");
    return result;
  };

  // Coalesced smooth motion loop: batches rapid touchmove delta without queue latency
  const flushMotion = async () => {
    if (motionInFlightRef.current) return;
    const { dx, dy } = motionDeltaRef.current;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;

    motionDeltaRef.current = { dx: 0, dy: 0 };
    motionInFlightRef.current = true;

    try {
      await executeRemoteAction({
        action: "touchpad_move",
        dx: Math.round(dx),
        dy: Math.round(dy),
      });
    } catch {
      // transient motion failure
    } finally {
      motionInFlightRef.current = false;
      if (Math.abs(motionDeltaRef.current.dx) >= 0.5 || Math.abs(motionDeltaRef.current.dy) >= 0.5) {
        void flushMotion();
      }
    }
  };

  // Send discrete user actions (clicks, keys, volume, hotkeys, screen snaps)
  const sendAction = async (payload: Record<string, unknown>) => {
    triggerHaptic();
    try {
      await executeRemoteAction(payload);
    } catch (error) {
      setControlError(error instanceof Error ? error.message : "Connection lost. Action was not retried.");
    }
  };

  // Touchpad touch handlers (high-fidelity relative tracking)
  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    const touch = e.touches[0];
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
    lastTouchRef.current = { x: touch.clientX, y: touch.clientY };
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!lastTouchRef.current) return;
    const touch = e.touches[0];
    const dx = (touch.clientX - lastTouchRef.current.x) * 1.5;
    const dy = (touch.clientY - lastTouchRef.current.y) * 1.5;
    lastTouchRef.current = { x: touch.clientX, y: touch.clientY };

    motionDeltaRef.current.dx += dx;
    motionDeltaRef.current.dy += dy;

    void flushMotion();
  };

  const handleTouchEnd = () => {
    if (touchStartRef.current && lastTouchRef.current) {
      const dist = Math.hypot(
        lastTouchRef.current.x - touchStartRef.current.x,
        lastTouchRef.current.y - touchStartRef.current.y,
      );
      if (dist < 8) {
        void sendAction({ action: "click_mouse", button: "left" });
      }
    }
    touchStartRef.current = null;
    lastTouchRef.current = null;
    void flushMotion();
  };

  const handleScrollTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const touch = e.touches[0];
    if (lastTouchRef.current) {
      const dy = (lastTouchRef.current.y - touch.clientY) * 14;
      if (Math.abs(dy) > 2) {
        void sendAction({ action: "scroll", dy: Math.round(dy) });
      }
    }
    lastTouchRef.current = { x: touch.clientX, y: touch.clientY };
  };

  // Jarvis command submission
  const handleSendJarvis = async (cmdText?: string) => {
    triggerHaptic();
    const cmd = (cmdText || jarvisCommand).trim();
    if (!cmd) return;

    setJarvisCommand("");
    setIsSendingJarvis(true);
    setJarvisResponse("Processing instruction...");
    setJarvisChatHistory((prev) => [...prev, { role: "user", text: cmd }]);

    try {
      jarvisAbortRef.current?.abort();
      const controller = new AbortController();
      jarvisAbortRef.current = controller;
      const res = await controlFetch("/api/jarvis/chat", {
        method: "POST",
        headers: getAuthHeaders(),
        signal: controller.signal,
        body: JSON.stringify({
          messages: [{ role: "user", content: cmd }],
          mode: "chat",
          clientTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
        }),
      });

      let reply = "";
      const contentType = res.headers.get("content-type") || "";
      if (contentType.includes("text/event-stream") && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let accumulated = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n\n");
          buffer = lines.pop() || "";

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith("data: ")) continue;
            const jsonStr = trimmed.slice(6).trim();
            if (!jsonStr) continue;

            try {
              const ev = JSON.parse(jsonStr);
              if (ev.type === "text_delta" && ev.text) {
                accumulated += ev.text;
                setJarvisResponse(accumulated);
              } else if (ev.type === "error" && ev.message) {
                accumulated = ev.message;
                setJarvisResponse(accumulated);
              }
            } catch {}
          }
        }
        reply = accumulated.trim() || "Command executed autonomously, Sir.";
      } else {
        const data = await res.json().catch(() => ({}));
        reply = data.reply || data.message || "Command executed autonomously, Sir.";
      }

      setJarvisResponse(reply);
      setJarvisChatHistory((prev) => [...prev, { role: "assistant", text: reply }]);
      void playJarvisVoice(reply);
    } catch {
      setJarvisResponse("Network request failed.");
    } finally {
      setIsSendingJarvis(false);
    }
  };

  const playJarvisVoice = async (text: string) => {
    const clean = (text || "").replace(/[#*_`~[\]()]/g, " ").replace(/\s+/g, " ").trim();
    if (!clean || clean.length < 2) return;
    try {
      setIsSpeakingVoice(true);
      const res = await fetch("/api/jarvis/voice", {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify({ text: clean.slice(0, 400) }),
      });
      if (res.ok) {
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        const cleanup = () => {
          setIsSpeakingVoice(false);
          URL.revokeObjectURL(url);
        };
        audio.onended = cleanup;
        audio.onerror = cleanup;
        try {
          await audio.play();
        } catch {
          // Autoplay policy or missing audio device: release the blob URL.
          cleanup();
        }
      } else {
        setIsSpeakingVoice(false);
      }
    } catch {
      setIsSpeakingVoice(false);
    }
  };

  // Touch-to-click on desktop screen mirror
  const triggerScreenActuation = (clientX: number, clientY: number) => {
    if (!screenImgRef.current) return;
    const rect = screenImgRef.current.getBoundingClientRect();
    const clickX = clientX - rect.left;
    const clickY = clientY - rect.top;
    const xNorm = Math.round(Math.max(0, Math.min(1000, (clickX / rect.width) * 1000)));
    const yNorm = Math.round(Math.max(0, Math.min(1000, (clickY / rect.height) * 1000)));

    setTouchRipples((prev) => [...prev.slice(-3), { x: clickX, y: clickY, id: Date.now() }]);
    triggerHaptic();

    if (clickMode === "double") {
      sendAction({ action: "double_click", x: xNorm, y: yNorm });
    } else if (clickMode === "right") {
      sendAction({ action: "click_mouse", x: xNorm, y: yNorm, button: "right" });
    } else {
      sendAction({ action: "click_mouse", x: xNorm, y: yNorm, button: "left" });
    }
    setTimeout(() => handleSnapScreen(false), 450);
  };

  const handleScreenClick = (e: React.MouseEvent<HTMLDivElement>) => {
    // Touch input already actuated via onTouchStart; ignore the synthetic click
    // the mobile browser fires right after, or every tap would click twice.
    if (e.timeStamp - lastScreenTouchAtRef.current < 800) return;
    triggerScreenActuation(e.clientX, e.clientY);
  };

  const handleScreenTouch = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!e.touches[0]) return;
    lastScreenTouchAtRef.current = e.timeStamp;
    triggerScreenActuation(e.touches[0].clientX, e.touches[0].clientY);
  };

  // Voice speech recognition for Jarvis on mobile
  const toggleMobileVoice = () => {
    triggerHaptic();
    const win = window as MobileSpeechWindow;
    const SpeechRecognition = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (!SpeechRecognition) {
      alert("Speech recognition not supported in this mobile browser.");
      return;
    }

    if (isListeningJarvis) {
      voiceRecognitionRef.current?.stop();
      setIsListeningJarvis(false);
      return;
    }

    try {
      const rec = new SpeechRecognition();
      voiceRecognitionRef.current = rec;
      rec.continuous = false;
      rec.interimResults = false;
      rec.lang = "en-US";

      rec.onstart = () => setIsListeningJarvis(true);
      rec.onresult = (e) => {
        const transcript = e.results[0]?.[0]?.transcript || "";
        setIsListeningJarvis(false);
        if (transcript) setJarvisCommand(transcript);
      };
      rec.onerror = () => setIsListeningJarvis(false);
      rec.onend = () => { voiceRecognitionRef.current = null; setIsListeningJarvis(false); };
      rec.start();
    } catch {
      setIsListeningJarvis(false);
    }
  };

  // Desktop Screen capture. Guards against overlapping polls, stale tokens and
  // silent failures: the preview is only replaced by a NEWER successful capture.
  const handleSnapScreen = async (showLoading = true) => {
    if (screenSnapInFlightRef.current) return;
    screenSnapInFlightRef.current = true;
    const seq = ++screenSnapSeqRef.current;
    if (showLoading) setIsLoadingScreen(true);
    try {
      const headers = getAuthHeaders();
      const token = sessionToken || (typeof localStorage !== "undefined" ? localStorage.getItem("agentic_session_token") : "") || "";
      const res = await fetch("/api/remote", {
        method: "POST",
        headers,
        body: JSON.stringify({
          action: "system_action",
          systemAction: "screenshot",
          sessionToken: token || undefined,
        }),
      });
      if (res.status === 401) {
        unpairRef.current?.();
        setControlError("Remote session expired. Pair the controller again.");
        return;
      }
      const data = await res.json().catch(() => ({}));
      const shot = typeof data?.screenshot === "string" ? data.screenshot : "";
      if (!res.ok || !shot) {
        setControlError(typeof data?.error === "string" ? data.error : "Screen capture failed on the host.");
        return;
      }
      if (seq === screenSnapSeqRef.current) {
        setScreenPreviewUrl(shot.startsWith("data:") ? shot : `data:image/png;base64,${shot}`);
        setControlError("");
      }
    } catch {
      setControlError("Could not reach the host for a screen capture.");
    } finally {
      screenSnapInFlightRef.current = false;
      if (showLoading) setIsLoadingScreen(false);
    }
  };

  // Auto-refresh screen preview when live toggle is on
  useEffect(() => {
    if (!autoRefreshScreen || !isPaired) return;
    const interval = setInterval(() => {
      void handleSnapScreen(false);
    }, 2500);
    return () => clearInterval(interval);
  }, [autoRefreshScreen, isPaired]);

  // Initial screen snap on mobile when paired
  useEffect(() => {
    if (isStandalone && isPaired && !screenPreviewUrl) {
      void handleSnapScreen(false);
    }
  }, [isStandalone, isPaired, screenPreviewUrl]);

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        minHeight: isStandalone ? "100vh" : "680px",
        background: "#08090f",
        color: "#ffffff",
        fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
        overflowX: "hidden",
      }}
    >
      {controlError && <p className="remote-action-error" role="alert">{controlError}</p>}
      {/* ── 1. STICKY TOP HEADER & PAIRING STATUS ── */}
      <header
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "12px 16px",
          background: "#0f111a",
          borderBottom: "1px solid rgba(255,255,255,0.08)",
          position: "sticky",
          top: 0,
          zIndex: 50,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
          <div
            style={{
              width: "32px",
              height: "32px",
              borderRadius: "8px",
              background: "linear-gradient(135deg, #ef4444 0%, #a855f7 100%)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Smartphone size={17} color="#ffffff" />
          </div>
          <div>
            <div style={{ fontSize: "13px", fontWeight: 800, letterSpacing: "-0.01em" }}>AGENTIC OS MOBILE</div>
            <div style={{ fontSize: "10px", color: "rgba(255,255,255,0.5)", display: "flex", alignItems: "center", gap: "4px" }}>
              <span style={{ width: "6px", height: "6px", borderRadius: "50%", background: isPaired ? "#10b981" : "#f59e0b", display: "inline-block" }} />
              <span>{isPaired ? "Paired controller" : "Awaiting pairing"}{pairingActive && pairingPin ? ` · #${pairingPin}` : ""}</span>
              {isStandalone && isPaired && (
                <button
                  type="button"
                  onClick={handleUnpair}
                  style={{
                    background: "transparent",
                    border: "none",
                    color: "rgba(255,255,255,0.45)",
                    fontSize: "9.5px",
                    cursor: "pointer",
                    textDecoration: "underline",
                    marginLeft: "4px",
                  }}
                >
                  Unpair
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Telemetry Pills, Desktop Switcher & QR Button */}
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <Link
            href="/"
            style={{
              display: "flex",
              alignItems: "center",
              gap: "5px",
              background: "linear-gradient(135deg, rgba(56, 189, 248, 0.2) 0%, rgba(37, 99, 235, 0.2) 100%)",
              border: "1px solid rgba(56, 189, 248, 0.45)",
              borderRadius: "7px",
              padding: "5px 10px",
              color: "#38bdf8",
              fontSize: "11px",
              fontWeight: 700,
              textDecoration: "none",
            }}
            title="Open Whole Desktop Agentic OS"
          >
            <LayoutDashboard size={13} />
            <span>Whole Desktop OS</span>
          </Link>
          <span style={{ fontSize: "10px", background: "rgba(255,255,255,0.06)", padding: "4px 7px", borderRadius: "6px", border: "1px solid rgba(255,255,255,0.08)" }}>
            CPU {telemetry.cpu !== null ? `${telemetry.cpu}%` : "—"}
          </span>
          <button
            type="button"
            onClick={() => setShowQrModal(true)}
            disabled={!canShareMobileUrl}
            style={{ background: "rgba(255,255,255,0.08)", border: "none", borderRadius: "6px", padding: "6px", color: "#ffffff", cursor: "pointer", display: "flex", alignItems: "center" }}
            title={canShareMobileUrl ? "Scan QR Code" : "Start a reachable connection before sharing a QR code"}
          >
            <QrCode size={16} />
          </button>
        </div>
      </header>

      {/* QR Code & Pairing Modal */}
      {showQrModal && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.85)",
            backdropFilter: "blur(6px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 100,
            padding: "20px",
          }}
        >
          <div style={{ background: "#131624", borderRadius: "16px", border: "1px solid rgba(255,255,255,0.12)", padding: "24px", maxWidth: "360px", width: "100%", textAlign: "center", display: "flex", flexDirection: "column", gap: "14px" }}>
            <div style={{ fontSize: "16px", fontWeight: 700 }}>Connect Any Phone</div>
            <p style={{ fontSize: "12px", color: "rgba(255,255,255,0.65)", margin: 0 }}>
              {canShareMobileUrl ? "Scan the QR code with your phone camera to open Agentic OS:" : "A localhost link only opens on this computer. Enable and select a reachable connection first."}
            </p>

            {/* Target Mode Selector */}
            <div style={{ display: "flex", gap: "6px", background: "rgba(0,0,0,0.4)", padding: "4px", borderRadius: "8px", border: "1px solid rgba(255,255,255,0.08)" }}>
              <button
                type="button"
                onClick={() => setQrTarget("remote")}
                style={{
                  flex: 1,
                  padding: "6px 8px",
                  borderRadius: "6px",
                  border: "none",
                  background: qrTarget === "remote" ? "#ef4444" : "transparent",
                  color: "#ffffff",
                  fontSize: "11px",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Touchpad Only
              </button>
              <button
                type="button"
                onClick={() => setQrTarget("desktop")}
                disabled
                title="Pair in Remote first, then navigate to the full workspace"
                style={{
                  flex: 1,
                  padding: "6px 8px",
                  borderRadius: "6px",
                  border: "none",
                  background: qrTarget === "desktop" ? "#38bdf8" : "transparent",
                  color: qrTarget === "desktop" ? "#000000" : "#ffffff",
                  fontSize: "11px",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Full workspace after pairing
              </button>
            </div>

            {/* Live Scannable SVG QR Code */}
            {canShareMobileUrl && (pairingActive || (isTunnelSelected && tunnelStatus.bootstrapUrl)) ? <div
              style={{
                width: "160px",
                height: "160px",
                background: "#ffffff",
                padding: "10px",
                borderRadius: "14px",
                margin: "0 auto",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                boxShadow: "0 8px 24px rgba(0,0,0,0.6)",
              }}
              dangerouslySetInnerHTML={{ __html: qrSvg }}
            /> : <div role="status">Fresh pairing challenge unavailable.</div>}
            <div style={{ background: "#0c0e18", padding: "10px", borderRadius: "8px", border: "1px solid rgba(255,255,255,0.08)", fontSize: "12px", fontFamily: "monospace", color: "#38bdf8", wordBreak: "break-all" }}>
              {canShareMobileUrl ? directMobileUrl : "No reachable phone URL"}
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              <button
                type="button"
                onClick={copyWorkingUrl}
                disabled={!canShareMobileUrl || (!pairingActive && !(isTunnelSelected && tunnelStatus.bootstrapUrl))}
                style={{ background: copiedWorking ? "#10b981" : "#ef4444", border: "none", borderRadius: "8px", padding: "10px", color: "#ffffff", fontSize: "12px", fontWeight: 700, cursor: "pointer" }}
              >
                {copiedWorking ? "Copied Auto-Pair URL!" : "Copy Mobile URL (Instant Pair)"}
              </button>
              <button
                type="button"
                onClick={() => copyUrl(directMobileUrl)}
                disabled={!canShareMobileUrl}
                style={{ background: copied ? "#10b981" : "rgba(255,255,255,0.08)", border: "1px solid rgba(255,255,255,0.15)", borderRadius: "8px", padding: "8px", color: "#ffffff", fontSize: "11px", fontWeight: 600, cursor: "pointer" }}
              >
                {copied ? "Copied Direct Link!" : "Copy Clean Direct Link"}
              </button>
            </div>
            <button
              type="button"
              onClick={() => setShowQrModal(false)}
              style={{ background: "transparent", border: "none", color: "rgba(255,255,255,0.5)", fontSize: "12px", cursor: "pointer" }}
            >
              Close
            </button>
          </div>
        </div>
      )}

      {/* ── 2. ACTIVE VIEW CONTAINER ── */}
      <main style={{ flex: 1, padding: "16px", paddingBottom: "86px", overflowY: "auto" }}>
        {/* Mobile PIN Pairing Prompt (Visible on phone when not yet authenticated) */}
        {isStandalone && !isPaired && (
          <div
            style={{
              background: "linear-gradient(135deg, rgba(239, 68, 68, 0.15) 0%, rgba(168, 85, 247, 0.15) 100%)",
              border: "1px solid rgba(239, 68, 68, 0.35)",
              borderRadius: "14px",
              padding: "16px",
              marginBottom: "16px",
              display: "flex",
              flexDirection: "column",
              gap: "10px",
              boxShadow: "0 4px 20px rgba(0,0,0,0.4)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <KeyRound size={18} color="#ef4444" />
              <span style={{ fontSize: "14px", fontWeight: 700, color: "#ffffff" }}>Pair Mobile Phone</span>
            </div>
            <p style={{ fontSize: "12px", color: "rgba(255,255,255,0.75)", margin: 0, lineHeight: 1.4 }}>
              Enter the 6-digit PIN displayed at the top of your desktop screen to authorize phone control:
            </p>
            <form onSubmit={handlePinSubmit} style={{ display: "flex", gap: "8px" }}>
              <input
                type="text"
                maxLength={6}
                placeholder="PIN e.g. 849201"
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value.replace(/\D/g, ""))}
                style={{
                  flex: 1,
                  background: "#0c0e18",
                  border: "1px solid rgba(255,255,255,0.2)",
                  borderRadius: "8px",
                  padding: "10px 12px",
                  color: "#38bdf8",
                  fontSize: "16px",
                  fontFamily: "monospace",
                  letterSpacing: "4px",
                  textAlign: "center",
                  outline: "none",
                }}
              />
              <button
                type="submit"
                disabled={isPairingPin || pinInput.length < 6}
                style={{
                  background: pinInput.length === 6 ? "#ef4444" : "rgba(255,255,255,0.1)",
                  border: "none",
                  borderRadius: "8px",
                  padding: "0 18px",
                  color: "#ffffff",
                  fontWeight: 700,
                  fontSize: "12px",
                  cursor: pinInput.length === 6 ? "pointer" : "not-allowed",
                  display: "flex",
                  alignItems: "center",
                  gap: "6px",
                }}
              >
                {isPairingPin ? <Loader2 size={14} className="animate-spin" /> : "Connect"}
              </button>
            </form>
            {pinError && <div style={{ fontSize: "11px", color: "#f87171" }}>{pinError}</div>}
          </div>
        )}
        {/* ── REMOTE ACCESS (AWAY FROM HOME) CONTROL SURFACE ── */}
        {!isStandalone && (
          <div
            style={{
              background: "linear-gradient(135deg, rgba(13, 17, 28, 0.95) 0%, rgba(20, 24, 38, 0.95) 100%)",
              border: `1px solid ${
                tunnelStatus.state === "READY"
                  ? "rgba(16, 185, 129, 0.4)"
                  : tunnelStatus.state === "STARTING"
                  ? "rgba(245, 158, 11, 0.4)"
                  : tunnelStatus.state === "FAILED"
                  ? "rgba(239, 68, 68, 0.4)"
                  : "rgba(255, 255, 255, 0.1)"
              }`,
              borderRadius: "16px",
              padding: "20px",
              marginBottom: "20px",
              display: "flex",
              flexDirection: "column",
              gap: "16px",
              boxShadow: "0 12px 36px rgba(0,0,0,0.5)",
              position: "relative",
              overflow: "hidden",
            }}
          >
            {/* Header: Title & Switch */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "12px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                <div
                  style={{
                    width: "40px",
                    height: "40px",
                    borderRadius: "12px",
                    background:
                      tunnelStatus.state === "READY"
                        ? "linear-gradient(135deg, #10b981 0%, #059669 100%)"
                        : tunnelStatus.state === "STARTING"
                        ? "linear-gradient(135deg, #f59e0b 0%, #d97706 100%)"
                        : "linear-gradient(135deg, #374151 0%, #1f2937 100%)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    boxShadow: tunnelStatus.state === "READY" ? "0 0 15px rgba(16,185,129,0.4)" : "none",
                  }}
                >
                  <Cloud size={20} color="#ffffff" />
                </div>
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <span style={{ fontSize: "16px", fontWeight: 700, color: "#ffffff" }}>
                      Remote Access (Away from Home)
                    </span>
                    {/* Status Badge */}
                    <span
                      style={{
                        fontSize: "11px",
                        fontWeight: 600,
                        padding: "2px 8px",
                        borderRadius: "20px",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "4px",
                        background:
                          tunnelStatus.state === "READY"
                            ? "rgba(16, 185, 129, 0.15)"
                            : tunnelStatus.state === "STARTING"
                            ? "rgba(245, 158, 11, 0.15)"
                            : tunnelStatus.state === "FAILED"
                            ? "rgba(239, 68, 68, 0.15)"
                            : "rgba(255, 255, 255, 0.08)",
                        color:
                          tunnelStatus.state === "READY"
                            ? "#10b981"
                            : tunnelStatus.state === "STARTING"
                            ? "#f59e0b"
                            : tunnelStatus.state === "FAILED"
                            ? "#ef4444"
                            : "rgba(255, 255, 255, 0.5)",
                        border: `1px solid ${
                          tunnelStatus.state === "READY"
                            ? "rgba(16, 185, 129, 0.3)"
                            : tunnelStatus.state === "STARTING"
                            ? "rgba(245, 158, 11, 0.3)"
                            : tunnelStatus.state === "FAILED"
                            ? "rgba(239, 68, 68, 0.3)"
                            : "rgba(255, 255, 255, 0.1)"
                        }`,
                      }}
                    >
                      {tunnelStatus.state === "STARTING" && <Loader2 size={10} className="animate-spin" />}
                      {tunnelStatus.state === "READY" ? "Active Tunnel" : tunnelStatus.state === "STARTING" ? "Starting..." : tunnelStatus.state === "FAILED" ? "Failed" : "Offline"}
                    </span>
                  </div>
                  <div style={{ fontSize: "12px", color: "rgba(255,255,255,0.6)", marginTop: "2px" }}>
                    Zero-config Cloudflare Quick Tunnel with single-use cryptographic token pairing.
                  </div>
                </div>
              </div>

              {/* Hardened Toggle Switch */}
              <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                <button
                  type="button"
                  disabled={tunnelLoading}
                  onClick={() =>
                    handleTunnelAction(
                      tunnelStatus.state === "READY" || tunnelStatus.state === "STARTING" ? "stop" : "start"
                    )
                  }
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                    padding: "8px 16px",
                    borderRadius: "10px",
                    border: "none",
                    background:
                      tunnelStatus.state === "READY"
                        ? "#ef4444"
                        : tunnelStatus.state === "STARTING"
                        ? "#f59e0b"
                        : "linear-gradient(135deg, #10b981 0%, #059669 100%)",
                    color: "#ffffff",
                    fontSize: "12.5px",
                    fontWeight: 700,
                    cursor: tunnelLoading ? "wait" : "pointer",
                    opacity: tunnelLoading ? 0.7 : 1,
                    transition: "all 0.2s ease",
                  }}
                >
                  {tunnelLoading ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Power size={14} />
                  )}
                  <span>
                    {tunnelStatus.state === "READY"
                      ? "Stop Tunnel"
                      : tunnelStatus.state === "STARTING"
                      ? "Starting..."
                      : "Start Tunnel"}
                  </span>
                </button>
              </div>
            </div>

            {/* Tunnel Body Content */}
            {tunnelStatus.state === "READY" && (
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr auto",
                  gap: "20px",
                  background: "rgba(0,0,0,0.3)",
                  border: "1px solid rgba(16, 185, 129, 0.2)",
                  borderRadius: "12px",
                  padding: "16px",
                  alignItems: "center",
                }}
              >
                <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                  <div>
                    <div style={{ fontSize: "11px", textTransform: "uppercase", color: "#10b981", fontWeight: 700, letterSpacing: "0.05em" }}>
                      Cloudflare Edge Hostname
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: "8px", marginTop: "4px", flexWrap: "wrap" }}>
                      <span style={{ fontFamily: "monospace", fontSize: "13px", color: "#ffffff", background: "rgba(0,0,0,0.5)", padding: "6px 10px", borderRadius: "6px", border: "1px solid rgba(255,255,255,0.1)" }}>
                        {tunnelStatus.publicUrl}
                      </span>
                      <button
                        type="button"
                        onClick={() => copyTunnelUrl(tunnelStatus.publicUrl || "")}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: "4px",
                          padding: "6px 10px",
                          background: "rgba(255,255,255,0.08)",
                          border: "1px solid rgba(255,255,255,0.15)",
                          borderRadius: "6px",
                          color: "#ffffff",
                          fontSize: "11px",
                          cursor: "pointer",
                        }}
                      >
                        {copiedTunnelUrl ? <Check size={12} color="#10b981" /> : <Copy size={12} />}
                        <span>{copiedTunnelUrl ? "Copied!" : "Copy"}</span>
                      </button>
                    </div>
                  </div>

                  {/* Device Claim Status & Countdown */}
                  <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
                    {tunnelStatus.isClaimed ? (
                      <div style={{ display: "flex", alignItems: "center", gap: "6px", color: "#10b981", fontSize: "12px", fontWeight: 600 }}>
                        <ShieldCheck size={16} />
                        <span>Connected: Mobile Device Paired (Remote Session Active)</span>
                      </div>
                    ) : (
                      <div style={{ display: "flex", alignItems: "center", gap: "6px", color: "#f59e0b", fontSize: "12px", fontWeight: 600 }}>
                        <ShieldAlert size={16} />
                        <span>Awaiting Scan — {countdownText || "Valid for 5 mins"}</span>
                      </div>
                    )}
                    {tunnelStatus.pid && (
                      <span style={{ fontSize: "11px", color: "rgba(255,255,255,0.4)", fontFamily: "monospace" }}>
                        PID: {tunnelStatus.pid}
                      </span>
                    )}
                  </div>

                  {/* Actions: Regenerate Token & Kill Tunnel */}
                  <div style={{ display: "flex", gap: "8px", marginTop: "4px" }}>
                    <button
                      type="button"
                      disabled={tunnelLoading}
                      onClick={() => handleTunnelAction("regenerate_token")}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "6px",
                        padding: "6px 12px",
                        background: "rgba(56, 189, 248, 0.15)",
                        border: "1px solid rgba(56, 189, 248, 0.3)",
                        borderRadius: "6px",
                        color: "#38bdf8",
                        fontSize: "11.5px",
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      <RefreshCw size={12} />
                      <span>Regenerate Token</span>
                    </button>
                    <button
                      type="button"
                      disabled={tunnelLoading}
                      onClick={() => handleTunnelAction("stop")}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "6px",
                        padding: "6px 12px",
                        background: "rgba(239, 68, 68, 0.15)",
                        border: "1px solid rgba(239, 68, 68, 0.3)",
                        borderRadius: "6px",
                        color: "#ef4444",
                        fontSize: "11.5px",
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      <Power size={12} />
                      <span>Kill Tunnel</span>
                    </button>
                  </div>
                </div>

                {/* QR Code Container */}
                {tunnelQrSvg && (
                  <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "6px" }}>
                    <div
                      style={{
                        width: "140px",
                        height: "140px",
                        background: "#ffffff",
                        padding: "8px",
                        borderRadius: "10px",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        boxShadow: "0 6px 20px rgba(0,0,0,0.5)",
                      }}
                      dangerouslySetInnerHTML={{ __html: tunnelQrSvg }}
                    />
                    <span style={{ fontSize: "10px", color: "rgba(255,255,255,0.5)", fontWeight: 500 }}>
                      Single-use Bootstrap QR
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Starting / Error feedback */}
            {tunnelStatus.state === "STARTING" && (
              <div style={{ display: "flex", alignItems: "center", gap: "10px", background: "rgba(245, 158, 11, 0.1)", border: "1px solid rgba(245, 158, 11, 0.25)", padding: "12px 16px", borderRadius: "10px", fontSize: "12.5px", color: "#f59e0b" }}>
                <Loader2 size={16} className="animate-spin" />
                <span>Spawning Cloudflare Quick Tunnel supervisor and resolving public trycloudflare.com hostname...</span>
              </div>
            )}

            {tunnelStatus.state === "FAILED" && (
              <div style={{ display: "flex", alignItems: "center", gap: "10px", background: "rgba(239, 68, 68, 0.1)", border: "1px solid rgba(239, 68, 68, 0.25)", padding: "12px 16px", borderRadius: "10px", fontSize: "12.5px", color: "#ef4444" }}>
                <AlertTriangle size={16} />
                <span>{tunnelStatus.lastError || "Tunnel failed to start. Ensure cloudflared is accessible."}</span>
              </div>
            )}
          </div>
        )}

        {/* Mobile Pairing Hero Card (Visible on desktop or when pairing) */}
        {!isStandalone && (
          <div
            style={{
              background: "linear-gradient(135deg, rgba(17, 24, 39, 0.95) 0%, rgba(30, 27, 46, 0.95) 100%)",
              border: "1px solid rgba(56, 189, 248, 0.25)",
              borderRadius: "14px",
              padding: "20px",
              marginBottom: "20px",
              display: "grid",
              gridTemplateColumns: "1fr auto",
              gap: "20px",
              alignItems: "center",
              boxShadow: "0 10px 30px rgba(0,0,0,0.6)",
            }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                <div style={{ width: "38px", height: "38px", borderRadius: "10px", background: "linear-gradient(135deg, #38bdf8 0%, #ef4444 100%)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                  <Smartphone size={20} color="#ffffff" />
                </div>
                <div>
                  <div style={{ fontSize: "16px", fontWeight: 700, color: "#ffffff" }}>
                    Connect Mobile to Agentic OS
                  </div>
                  <div style={{ fontSize: "12px", color: "rgba(255,255,255,0.65)" }}>
                    {qrTarget === "desktop"
                      ? "Scan with your phone camera to open the complete Desktop Agentic OS on your mobile browser."
                      : "Scan with your phone camera to open the wireless touchpad & remote controller on mobile."}
                  </div>
                </div>
              </div>

              {/* Target & Network Mode Selectors */}
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
                {/* Target Mode Selector Tabs */}
                <div style={{ display: "flex", gap: "6px", background: "rgba(0,0,0,0.35)", padding: "4px", borderRadius: "8px", border: "1px solid rgba(255,255,255,0.08)", width: "fit-content" }}>
                  <button
                    type="button"
                    onClick={() => setQrTarget("remote")}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "5px",
                      padding: "6px 12px",
                      borderRadius: "6px",
                      border: "none",
                      background: qrTarget === "remote" ? "linear-gradient(135deg, #ef4444 0%, #dc2626 100%)" : "transparent",
                      color: "#ffffff",
                      fontSize: "11.5px",
                      fontWeight: qrTarget === "remote" ? 700 : 500,
                      cursor: "pointer",
                    }}
                  >
                    <Smartphone size={13} />
                    <span>Touchpad Only</span>
                    <span style={{ fontSize: "9.5px", background: "rgba(255,255,255,0.2)", padding: "1px 5px", borderRadius: "3px" }}>Default</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setQrTarget("desktop")}
                    disabled
                    title="Pair in Remote first, then navigate to the full workspace"
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "5px",
                      padding: "6px 12px",
                      borderRadius: "6px",
                      border: "none",
                      background: qrTarget === "desktop" ? "linear-gradient(135deg, #38bdf8 0%, #2563eb 100%)" : "transparent",
                      color: "#ffffff",
                      fontSize: "11.5px",
                      fontWeight: qrTarget === "desktop" ? 700 : 500,
                      cursor: "pointer",
                    }}
                  >
                    <LayoutDashboard size={13} />
                    <span>Full workspace after pairing</span>
                  </button>
                </div>

                {/* Network Type Selector (If Tunnel Active) */}
                {hasActiveTunnel && (
                  <div style={{ display: "flex", gap: "4px", background: "rgba(0,0,0,0.35)", padding: "4px", borderRadius: "8px", border: "1px solid rgba(16,185,129,0.3)" }}>
                    <button
                      type="button"
                      onClick={() => setNetworkType("lan")}
                      style={{
                        padding: "5px 10px",
                        borderRadius: "5px",
                        border: "none",
                        background: networkType === "lan" ? "#10b981" : "transparent",
                        color: networkType === "lan" ? "#000000" : "rgba(255,255,255,0.7)",
                        fontSize: "11px",
                        fontWeight: 700,
                        cursor: "pointer",
                      }}
                    >
                      Wi-Fi LAN
                    </button>
                    <button
                      type="button"
                      onClick={() => setNetworkType("tunnel")}
                      style={{
                        padding: "5px 10px",
                        borderRadius: "5px",
                        border: "none",
                        background: networkType === "tunnel" ? "#38bdf8" : "transparent",
                        color: networkType === "tunnel" ? "#000000" : "rgba(255,255,255,0.7)",
                        fontSize: "11px",
                        fontWeight: 700,
                        cursor: "pointer",
                      }}
                    >
                      Cloudflare Tunnel
                    </button>
                  </div>
                )}
              </div>

              {/* Host / IP Configuration Strip */}
              <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                {!canShareMobileUrl && <p role="status" style={{ margin: 0, color: "#fbbf24", fontSize: "12px" }}>A reachable HTTPS connection is required before sharing a phone link. The default server listens on loopback; start an authenticated tunnel and select Cloudflare Tunnel.</p>}
                <button type="button" className="button" disabled={!canShareMobileUrl} onClick={() => void fetchPairingChallenge()} style={{ alignSelf: "flex-start" }}>Generate pairing code</button>
                <small style={{ color: "rgba(255,255,255,0.55)" }}>{pairingActive ? "Pairing challenge ready for one controller." : pairingData ? "Pairing challenge expired. Generate a new code." : "No pairing challenge has been requested."}</small>
                {isEditingIp ? (
                  <div style={{ display: "flex", alignItems: "center", gap: "8px", background: "rgba(0,0,0,0.6)", padding: "8px 12px", borderRadius: "8px", border: "1px solid rgba(56,189,248,0.35)", flexWrap: "wrap" }}>
                    <span style={{ fontSize: "11px", color: "rgba(255,255,255,0.6)" }}>Host IP:</span>
                    <input
                      type="text"
                      value={customIpInput}
                      onChange={(e) => setCustomIpInput(e.target.value)}
                      placeholder="e.g. 192.168.0.36"
                      style={{ background: "#0c0e18", border: "1px solid rgba(255,255,255,0.2)", borderRadius: "6px", padding: "4px 8px", color: "#38bdf8", fontSize: "12px", fontFamily: "monospace", width: "140px" }}
                    />
                    <span style={{ fontSize: "11px", color: "rgba(255,255,255,0.6)" }}>Port:</span>
                    <input
                      type="text"
                      value={customPortInput}
                      onChange={(e) => setCustomPortInput(e.target.value)}
                      placeholder="3000"
                      style={{ background: "#0c0e18", border: "1px solid rgba(255,255,255,0.2)", borderRadius: "6px", padding: "4px 8px", color: "#38bdf8", fontSize: "12px", fontFamily: "monospace", width: "65px" }}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (customIpInput.trim()) setLocalIp(customIpInput.trim());
                        if (customPortInput.trim()) setPort(customPortInput.trim());
                        setIsEditingIp(false);
                      }}
                      style={{ background: "#10b981", border: "none", borderRadius: "6px", padding: "4px 10px", color: "#000000", fontSize: "11px", fontWeight: 700, cursor: "pointer" }}
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await fetchPairingChallenge();
                        setIsEditingIp(false);
                      }}
                      style={{ background: "rgba(255,255,255,0.1)", border: "none", borderRadius: "6px", padding: "4px 10px", color: "#ffffff", fontSize: "11px", cursor: "pointer" }}
                    >
                      Auto-Detect
                    </button>
                  </div>
                ) : (
                  <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap", marginTop: "2px" }}>
                    <div style={{ background: "rgba(0,0,0,0.5)", border: "1px solid rgba(56,189,248,0.3)", borderRadius: "8px", padding: "8px 14px", color: "#38bdf8", fontFamily: "monospace", fontSize: "12px", display: "flex", alignItems: "center", gap: "8px" }}>
                      <span>{directMobileUrl}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsEditingIp(true)}
                      style={{ background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: "8px", padding: "7px 10px", color: "rgba(255,255,255,0.7)", fontSize: "11px", cursor: "pointer" }}
                      title="Edit Host IP or Port"
                    >
                      Edit IP
                    </button>
                  </div>
                )}

                {/* Action Buttons: Copy Working URL, Copy Direct, Open */}
                <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                  <button
                    type="button"
                    onClick={copyWorkingUrl}
                    disabled={!canShareMobileUrl || (!pairingActive && !(isTunnelSelected && tunnelStatus.bootstrapUrl))}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "6px",
                      padding: "8px 14px",
                      background: copiedWorking ? "#10b981" : "linear-gradient(135deg, #ef4444 0%, #dc2626 100%)",
                      border: "none",
                      color: "#ffffff",
                      borderRadius: "8px",
                      fontSize: "12px",
                      fontWeight: 700,
                      cursor: "pointer",
                      boxShadow: "0 2px 10px rgba(239,68,68,0.3)",
                    }}
                  >
                    {copiedWorking ? <Check size={14} /> : <Copy size={14} />}
                    <span>{copiedWorking ? "Copied Auto-Pair URL!" : "Copy Mobile URL (Instant Pair)"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => copyUrl(directMobileUrl)}
                    disabled={!canShareMobileUrl}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "6px",
                      padding: "8px 12px",
                      background: "rgba(255,255,255,0.08)",
                      border: "1px solid rgba(255,255,255,0.15)",
                      color: "#ffffff",
                      borderRadius: "8px",
                      fontSize: "11.5px",
                      cursor: "pointer",
                    }}
                  >
                    {copied ? <Check size={13} color="#10b981" /> : <Copy size={13} />}
                    <span>{copied ? "Copied!" : "Copy Direct Link"}</span>
                  </button>

                  {canShareMobileUrl && <a
                    href={directMobileUrl}
                    target="_blank"
                    rel="noreferrer"
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "5px",
                      padding: "8px 12px",
                      background: "rgba(56, 189, 248, 0.15)",
                      border: "1px solid rgba(56, 189, 248, 0.4)",
                      color: "#38bdf8",
                      borderRadius: "8px",
                      fontSize: "11.5px",
                      textDecoration: "none",
                      fontWeight: 600,
                    }}
                  >
                    <span>Open URL</span>
                    <ExternalLink size={12} />
                  </a>}

                  {pairingActive && pairingPin && <span style={{ fontSize: "11px", color: "rgba(255,255,255,0.45)", marginLeft: "4px" }}>
                    PIN: <strong style={{ color: "#ffffff", fontFamily: "monospace" }}>#{pairingPin}</strong>
                  </span>}
                </div>
              </div>
            </div>

            {/* Live Scannable SVG QR Code */}
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "8px" }}>
              {canShareMobileUrl && (pairingActive || (isTunnelSelected && tunnelStatus.bootstrapUrl)) ? <div
                style={{
                  width: "155px",
                  height: "155px",
                  background: "#ffffff",
                  padding: "10px",
                  borderRadius: "14px",
                  boxShadow: "0 10px 30px rgba(0,0,0,0.6), 0 0 0 1px rgba(255,255,255,0.2)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
                dangerouslySetInnerHTML={{ __html: qrSvg }}
              /> : <div style={{ width: "155px", height: "155px", border: "1px dashed rgba(255,255,255,0.3)", borderRadius: "14px", display: "grid", placeItems: "center", padding: "14px", textAlign: "center", fontSize: "11px", color: "rgba(255,255,255,0.6)" }}>Pairing QR appears when a reachable connection and fresh challenge are ready.</div>}
              <div style={{ textAlign: "center" }}>
                <span style={{ fontSize: "11px", color: "#38bdf8", fontWeight: 700, display: "block" }}>
                  {canShareMobileUrl ? "Scan with Phone Camera" : "Connection required"}
                </span>
                <span style={{ fontSize: "9.5px", color: "rgba(255,255,255,0.5)" }}>
                  {canShareMobileUrl ? `${qrTarget === "desktop" ? "Opens Desktop OS" : "Opens Touch Controller"} · Single-use pairing` : "Loopback links cannot open on a phone"}
                </span>
              </div>
            </div>
          </div>
        )}
        {/* ─────────────── TAB 1: DAILY BRIEF & AGENDA ─────────────── */}
        {mobileTab === "agenda" && (
          <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div>
                <h2 style={{ fontSize: "16px", fontWeight: 700, margin: 0 }}>Today&apos;s Daily Brief</h2>
                <p style={{ fontSize: "11px", color: "rgba(255,255,255,0.5)", margin: "2px 0 0" }}>
                  Synchronized executive agenda, missions &amp; intelligence.
                </p>
              </div>
              <button
                type="button"
                onClick={fetchBrief}
                style={{ background: "transparent", border: "none", color: "#ef4444", cursor: "pointer", padding: "4px" }}
              >
                <RefreshCw size={15} className={loadingBrief ? "spin" : ""} />
              </button>
            </div>

            {loadingBrief ? (
              <div style={{ padding: "40px 0", textAlign: "center", color: "rgba(255,255,255,0.5)" }}>
                <Loader2 size={22} className="spin" style={{ margin: "0 auto 8px" }} />
                <span style={{ fontSize: "12px" }}>Syncing executive agenda...</span>
              </div>
            ) : briefItems.length > 0 ? (
              <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                {briefItems.slice(0, 8).map((item, idx) => (
                  <div
                    key={idx}
                    style={{
                      background: "#121522",
                      padding: "12px 14px",
                      borderRadius: "10px",
                      border: "1px solid rgba(255,255,255,0.06)",
                      display: "flex",
                      flexDirection: "column",
                      gap: "3px",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                      <span style={{ fontSize: "9px", fontWeight: 800, color: "#ef4444", textTransform: "uppercase" }}>
                        {item.source || "BRIEF"}
                      </span>
                      <span style={{ fontSize: "9px", color: "rgba(255,255,255,0.4)" }}>{item.kind || "Agenda"}</span>
                    </div>
                    <div style={{ fontSize: "13px", fontWeight: 600, color: "#ffffff" }}>{item.title}</div>
                    {item.summary && <div style={{ fontSize: "11px", color: "rgba(255,255,255,0.6)", lineHeight: 1.4 }}>{item.summary}</div>}
                  </div>
                ))}
              </div>
            ) : (
              <div style={{ background: "#121522", padding: "20px", borderRadius: "12px", textAlign: "center", border: "1px solid rgba(255,255,255,0.06)" }}>
                <LayoutDashboard size={28} color="#ef4444" style={{ margin: "0 auto 8px" }} />
                <div style={{ fontSize: "13px", fontWeight: 600 }}>Daily Agenda Synchronized</div>
                <div style={{ fontSize: "11px", color: "rgba(255,255,255,0.5)", marginTop: "4px" }}>
                  All scheduled tasks and morning briefs are active on host desktop.
                </div>
              </div>
            )}
          </div>
        )}

        {/* ─────────────── TAB 2: WORK & CONTENT OS (Full Phone Access!) ─────────────── */}
        {mobileTab === "work" && (
          <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div>
                <h2 style={{ fontSize: "16px", fontWeight: 700, margin: 0 }}>Agentic Work &amp; Content OS</h2>
                <p style={{ fontSize: "11px", color: "rgba(255,255,255,0.5)", margin: "2px 0 0" }}>
                  Autonomous research, priority feed &amp; multi-platform queue.
                </p>
              </div>
              <button
                type="button"
                onClick={fetchWorkState}
                style={{ background: "transparent", border: "none", color: "#ef4444", cursor: "pointer", padding: "4px" }}
              >
                <RefreshCw size={15} className={workLoading ? "spin" : ""} />
              </button>
            </div>

            {/* Mobile Research Input */}
            <div style={{ background: "#121522", padding: "12px", borderRadius: "12px", border: "1px solid rgba(255,255,255,0.08)", display: "flex", flexDirection: "column", gap: "8px" }}>
              <span style={{ fontSize: "11px", fontWeight: 700, color: "rgba(255,255,255,0.7)" }}>Research Any Topic via Phone:</span>
              <div style={{ display: "flex", gap: "6px" }}>
                <input
                  type="text"
                  placeholder="e.g. latest autonomous agent frameworks..."
                  value={mobileResearchQuery}
                  onChange={(e) => setMobileResearchQuery(e.target.value)}
                  style={{ flex: 1, background: "#0c0e18", border: "1px solid rgba(255,255,255,0.1)", borderRadius: "8px", padding: "8px 10px", color: "#ffffff", fontSize: "12px", outline: "none" }}
                />
                <button
                  type="button"
                  onClick={async () => {
                    if (!mobileResearchQuery.trim() || mobileResearchBusyRef.current) return;
                    triggerHaptic();
                    mobileResearchBusyRef.current = true;
                    try {
                      const res = await fetch("/api/work", {
                        method: "POST",
                        headers: getAuthHeaders(),
                        body: JSON.stringify({ action: "research_now", query: mobileResearchQuery, depth: "sonar-pro" }),
                      });
                      const data = await res.json().catch(() => ({}));
                      if (res.ok && data.ok) {
                        setMobileResearchQuery("");
                        fetchWorkState();
                      } else {
                        setControlError(typeof data.error === "string" ? data.error : "Research job failed on the host.");
                      }
                    } finally {
                      mobileResearchBusyRef.current = false;
                    }
                  }}
                  style={{ background: "#ef4444", border: "none", borderRadius: "8px", padding: "0 12px", color: "#ffffff", fontSize: "12px", fontWeight: 700, cursor: "pointer" }}
                >
                  Research
                </button>
              </div>
            </div>

            {/* Today's Tasks on Phone */}
            <div style={{ background: "#121522", padding: "12px", borderRadius: "12px", border: "1px solid rgba(255,255,255,0.08)", display: "flex", flexDirection: "column", gap: "8px" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <span style={{ fontSize: "12px", fontWeight: 700 }}>Today&apos;s Board</span>
                <span style={{ fontSize: "10px", color: "rgba(255,255,255,0.4)" }}>
                  {workData?.tasks?.filter((t) => t.status === "open").length || 0} open
                </span>
              </div>

              {/* Add Task */}
              <div style={{ display: "flex", gap: "6px" }}>
                <input
                  type="text"
                  placeholder="Add quick task..."
                  value={mobileTaskInput}
                  onChange={(e) => setMobileTaskInput(e.target.value)}
                  onKeyDown={async (e) => {
                    if (e.key === "Enter" && mobileTaskInput.trim() && !mobileTaskBusyRef.current) {
                      e.preventDefault();
                      if (await submitMobileTask()) fetchWorkState();
                    }
                  }}
                  style={{ flex: 1, background: "#0c0e18", border: "1px solid rgba(255,255,255,0.1)", borderRadius: "8px", padding: "6px 10px", color: "#ffffff", fontSize: "11px", outline: "none" }}
                />
                <button
                  type="button"
                  onClick={async () => {
                    if (!mobileTaskInput.trim() || mobileTaskBusyRef.current) return;
                    triggerHaptic();
                    if (await submitMobileTask()) fetchWorkState();
                  }}
                  style={{ background: "#ef4444", border: "none", borderRadius: "8px", padding: "0 10px", color: "#ffffff", fontWeight: 700, cursor: "pointer" }}
                >
                  +
                </button>
              </div>

              {/* Task Items */}
              <div style={{ display: "flex", flexDirection: "column", gap: "6px", maxHeight: "140px", overflowY: "auto" }}>
                {workData?.tasks?.map((t) => (
                  <div
                    key={t.id}
                    onClick={async () => {
                      triggerHaptic();
                      await fetch("/api/work", {
                        method: "POST",
                        headers: getAuthHeaders(),
                        body: JSON.stringify({ action: "toggle_task", id: t.id }),
                      });
                      fetchWorkState();
                    }}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "8px",
                      background: "rgba(255,255,255,0.03)",
                      padding: "6px 10px",
                      borderRadius: "6px",
                      cursor: "pointer",
                    }}
                  >
                    <span
                      style={{
                        width: "14px",
                        height: "14px",
                        borderRadius: "3px",
                        border: `1px solid ${t.status === "done" ? "#10b981" : "rgba(255,255,255,0.3)"}`,
                        background: t.status === "done" ? "#10b981" : "transparent",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontSize: "9px",
                      }}
                    >
                      {t.status === "done" && "✓"}
                    </span>
                    <span
                      style={{
                        fontSize: "11px",
                        color: t.status === "done" ? "rgba(255,255,255,0.35)" : "#ffffff",
                        textDecoration: t.status === "done" ? "line-through" : "none",
                      }}
                    >
                      {t.title}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Priority Feed Articles on Phone */}
            <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <span style={{ fontSize: "12px", fontWeight: 700 }}>Priority Feed (0–100 Scores)</span>
                <button
                  type="button"
                  onClick={async () => {
                    triggerHaptic();
                    await fetch("/api/work", { method: "POST", headers: getAuthHeaders(), body: JSON.stringify({ action: "rank_feed" }) });
                    fetchWorkState();
                  }}
                  style={{ background: "transparent", border: "none", color: "#ef4444", fontSize: "10px", fontWeight: 700, cursor: "pointer" }}
                >
                  Rank Now
                </button>
              </div>

              {workData?.articles?.slice(0, 5).map((art) => (
                <div
                  key={art.id}
                  style={{
                    background: "#121522",
                    padding: "10px 12px",
                    borderRadius: "10px",
                    border: "1px solid rgba(255,255,255,0.06)",
                    display: "flex",
                    flexDirection: "column",
                    gap: "4px",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <span
                      style={{
                        fontSize: "11px",
                        fontWeight: 800,
                        color: art.priority_score >= 80 ? "#10b981" : "#f59e0b",
                        background: art.priority_score >= 80 ? "rgba(16,185,129,0.15)" : "rgba(245,158,11,0.15)",
                        padding: "2px 6px",
                        borderRadius: "4px",
                      }}
                    >
                      SCORE {art.priority_score}
                    </span>
                    <button
                      type="button"
                    onClick={async () => {
                      triggerHaptic();
                      const res = await fetch("/api/work", { method: "POST", headers: getAuthHeaders(), body: JSON.stringify({ action: "make_post", articleId: art.id }) });
                      const data = await res.json().catch(() => ({}));
                      if (res.ok && data.ok) {
                        fetchWorkState();
                        alert("Post drafted in Content Studio!");
                      } else {
                        alert(typeof data.error === "string" ? data.error : "Could not draft the post.");
                      }
                    }}
                      style={{ background: "#ef4444", border: "none", borderRadius: "6px", color: "#ffffff", padding: "4px 8px", fontSize: "10px", fontWeight: 600, cursor: "pointer" }}
                    >
                      Make Post →
                    </button>
                  </div>
                  <div style={{ fontSize: "12px", fontWeight: 600, color: "#ffffff" }}>{art.title}</div>
                  <div style={{ fontSize: "10px", color: "rgba(255,255,255,0.5)", lineHeight: 1.3 }}>{art.summary}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ─────────────── TAB 3: J.A.R.V.I.S. VOICE & CHAT ─────────────── */}
        {mobileTab === "jarvis" && (
          <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
            <div>
              <h2 style={{ fontSize: "16px", fontWeight: 700, margin: 0 }}>J.A.R.V.I.S. Mobile Agent</h2>
              <p style={{ fontSize: "11px", color: "rgba(255,255,255,0.5)", margin: "2px 0 0" }}>
                Tap the microphone to speak or send instructions to your desktop.
              </p>
            </div>

            {/* Big Tap to Speak Button */}
            <div style={{ display: "flex", justifyContent: "center", padding: "10px 0" }}>
              <button
                type="button"
                onClick={toggleMobileVoice}
                style={{
                  width: "72px",
                  height: "72px",
                  borderRadius: "50%",
                  background: isListeningJarvis
                    ? "radial-gradient(circle, #ef4444 0%, #991b1b 100%)"
                    : "radial-gradient(circle, #1e2438 0%, #101320 100%)",
                  border: `2px solid ${isListeningJarvis ? "#ef4444" : "rgba(255,255,255,0.2)"}`,
                  boxShadow: isListeningJarvis ? "0 0 24px rgba(239,68,68,0.6)" : "0 4px 12px rgba(0,0,0,0.5)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  color: "#ffffff",
                  cursor: "pointer",
                }}
              >
                {isListeningJarvis ? <Mic size={30} color="#ffffff" className="spin" /> : <Mic size={28} />}
              </button>
            </div>

            {/* Quick Mobile Action Chips */}
            <div style={{ display: "flex", gap: "6px", overflowX: "auto", paddingBottom: "4px" }}>
              <button
                type="button"
                onClick={() => {
                  sendAction({ action: "new_tab" });
                  setJarvisResponse("Opened new browser tab on desktop.");
                }}
                style={{ background: "rgba(56,189,248,0.15)", border: "1px solid rgba(56,189,248,0.3)", padding: "6px 10px", borderRadius: "16px", color: "#38bdf8", fontSize: "11px", fontWeight: 600, whiteSpace: "nowrap", cursor: "pointer" }}
              >
                🚀 New Browser Tab
              </button>
              <button
                type="button"
                onClick={() => handleSendJarvis("Take a desktop screenshot and verify foreground windows")}
                style={{ background: "rgba(239,68,68,0.15)", border: "1px solid rgba(239,68,68,0.3)", padding: "6px 10px", borderRadius: "16px", color: "#f87171", fontSize: "11px", fontWeight: 600, whiteSpace: "nowrap", cursor: "pointer" }}
              >
                📸 Snap Screen
              </button>
              <button
                type="button"
                onClick={() => handleSendJarvis("Play song arj kiya hai on youtube")}
                style={{ background: "rgba(168,85,247,0.15)", border: "1px solid rgba(168,85,247,0.3)", padding: "6px 10px", borderRadius: "16px", color: "#c084fc", fontSize: "11px", fontWeight: 600, whiteSpace: "nowrap", cursor: "pointer" }}
              >
                🎵 Play YouTube Track
              </button>
              <button
                type="button"
                onClick={() => handleSendJarvis("Deploy scraper worker to Hacker News and rank feed 0-100")}
                style={{ background: "rgba(16,185,129,0.15)", border: "1px solid rgba(16,185,129,0.3)", padding: "6px 10px", borderRadius: "16px", color: "#34d399", fontSize: "11px", fontWeight: 600, whiteSpace: "nowrap", cursor: "pointer" }}
              >
                ⚡ Scraper Ingest
              </button>
            </div>

            {/* Chat Transcript Log */}
            <div
              style={{
                background: "#101320",
                borderRadius: "12px",
                border: "1px solid rgba(255,255,255,0.08)",
                padding: "12px",
                maxHeight: "220px",
                overflowY: "auto",
                display: "flex",
                flexDirection: "column",
                gap: "8px",
              }}
            >
              {jarvisChatHistory.map((m, idx) => (
                <div
                  key={idx}
                  style={{
                    alignSelf: m.role === "user" ? "flex-end" : "flex-start",
                    background: m.role === "user" ? "rgba(239,68,68,0.2)" : "rgba(255,255,255,0.06)",
                    padding: "8px 12px",
                    borderRadius: "10px",
                    maxWidth: "85%",
                    fontSize: "12px",
                    lineHeight: 1.4,
                  }}
                >
                  <div style={{ fontSize: "9px", color: "rgba(255,255,255,0.4)", marginBottom: "2px" }}>
                    {m.role === "user" ? "You" : "Jarvis"}
                  </div>
                  {m.text}
                </div>
              ))}
            </div>

            {/* Input Bar */}
            <form onSubmit={(e) => { e.preventDefault(); handleSendJarvis(); }} style={{ display: "flex", gap: "8px" }}>
              <input
                type="text"
                value={jarvisCommand}
                onChange={(e) => setJarvisCommand(e.target.value)}
                placeholder="Ask Jarvis anything..."
                style={{
                  flex: 1,
                  background: "#121522",
                  border: "1px solid rgba(255,255,255,0.1)",
                  borderRadius: "10px",
                  padding: "10px 12px",
                  color: "#ffffff",
                  fontSize: "13px",
                  outline: "none",
                }}
              />
              <button
                type="submit"
                disabled={isSendingJarvis || !jarvisCommand.trim()}
                style={{
                  background: "#ef4444",
                  border: "none",
                  borderRadius: "10px",
                  padding: "0 16px",
                  color: "#ffffff",
                  cursor: "pointer",
                }}
              >
                {isSendingJarvis ? <Loader2 size={16} className="spin" /> : <Send size={16} />}
              </button>
            </form>
          </div>
        )}

        {/* ─────────────── TAB 4: AUTONOMOUS COMPUTER USE ─────────────── */}
        {mobileTab === "computer" && (
          <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
            <div>
              <h2 style={{ fontSize: "16px", fontWeight: 700, margin: 0 }}>Autonomous Computer Use</h2>
              <p style={{ fontSize: "11px", color: "rgba(255,255,255,0.5)", margin: "2px 0 0" }}>
                Trigger desktop workflows, launch applications &amp; monitor screen.
              </p>
            </div>

            {/* Desktop App Launcher */}
            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              <span style={{ fontSize: "11px", fontWeight: 700, color: "rgba(255,255,255,0.6)" }}>Desktop Apps:</span>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "8px" }}>
                <button
                  type="button"
                  onClick={() => sendAction({ action: "new_tab", url: "https://www.google.com" })}
                  style={{ background: "#121522", border: "1px solid rgba(56,189,248,0.25)", padding: "10px", borderRadius: "8px", color: "#38bdf8", fontSize: "11px", fontWeight: 600, cursor: "pointer" }}
                >
                  🌐 Chrome
                </button>
                <button
                  type="button"
                  onClick={() => sendAction({ action: "launch_app", app: "terminal" })}
                  style={{ background: "#121522", border: "1px solid rgba(16,185,129,0.25)", padding: "10px", borderRadius: "8px", color: "#34d399", fontSize: "11px", fontWeight: 600, cursor: "pointer" }}
                >
                  💻 Terminal
                </button>
                <button
                  type="button"
                  onClick={() => sendAction({ action: "launch_app", app: "notepad" })}
                  style={{ background: "#121522", border: "1px solid rgba(168,85,247,0.25)", padding: "10px", borderRadius: "8px", color: "#c084fc", fontSize: "11px", fontWeight: 600, cursor: "pointer" }}
                >
                  📝 Notepad
                </button>
                <button
                  type="button"
                  onClick={() => sendAction({ action: "launch_app", app: "calc" })}
                  style={{ background: "#121522", border: "1px solid rgba(245,158,11,0.25)", padding: "10px", borderRadius: "8px", color: "#fbbf24", fontSize: "11px", fontWeight: 600, cursor: "pointer" }}
                >
                  🔢 Calculator
                </button>
                <button
                  type="button"
                  onClick={() => sendAction({ action: "hotkey", hotkey: "alt_tab" })}
                  style={{ background: "#121522", border: "1px solid rgba(255,255,255,0.15)", padding: "10px", borderRadius: "8px", color: "#ffffff", fontSize: "11px", fontWeight: 600, cursor: "pointer" }}
                >
                  🔄 Alt+Tab
                </button>
                <button
                  type="button"
                  onClick={() => handleSnapScreen()}
                  style={{ background: "#121522", border: "1px solid rgba(239,68,68,0.25)", padding: "10px", borderRadius: "8px", color: "#ef4444", fontSize: "11px", fontWeight: 600, cursor: "pointer" }}
                >
                  📸 Screen Snap
                </button>
              </div>
            </div>

            {/* Virtual Keyboard Text Sender */}
            <div style={{ background: "#121522", padding: "12px", borderRadius: "10px", border: "1px solid rgba(255,255,255,0.08)", display: "flex", flexDirection: "column", gap: "8px" }}>
              <span style={{ fontSize: "11px", fontWeight: 700, color: "rgba(255,255,255,0.6)" }}>Type to PC Foreground Window:</span>
              <div style={{ display: "flex", gap: "6px" }}>
                <input
                  type="text"
                  placeholder="Text to type on host PC..."
                  value={textToSendToPc}
                  onChange={(e) => setTextToSendToPc(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && textToSendToPc) {
                      sendAction({ action: "send_keys", text: textToSendToPc });
                      setTextToSendToPc("");
                    }
                  }}
                  style={{ flex: 1, background: "#0c0e18", border: "1px solid rgba(255,255,255,0.1)", borderRadius: "6px", padding: "8px", color: "#ffffff", fontSize: "12px" }}
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!textToSendToPc) return;
                    sendAction({ action: "send_keys", text: textToSendToPc });
                    setTextToSendToPc("");
                  }}
                  style={{ background: "#ef4444", border: "none", borderRadius: "6px", padding: "0 12px", color: "#ffffff", fontSize: "11px", fontWeight: 700, cursor: "pointer" }}
                >
                  Type
                </button>
              </div>
            </div>

            {/* Interactive Desktop Screen Mirror with Touch-to-Click */}
            <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                  <span style={{ fontSize: "12px", fontWeight: 700, color: "#ffffff" }}>Interactive Screen Mirror:</span>
                  <span style={{ fontSize: "10px", background: "rgba(16,185,129,0.15)", color: "#10b981", padding: "2px 6px", borderRadius: "4px", border: "1px solid rgba(16,185,129,0.3)" }}>Touch to Click</span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <button
                    type="button"
                    onClick={() => handleSnapScreen()}
                    style={{ background: "transparent", border: "none", color: "#38bdf8", cursor: "pointer", padding: "2px", display: "flex", alignItems: "center" }}
                    title="Refresh Screen"
                  >
                    <RefreshCw size={13} className={isLoadingScreen ? "spin" : ""} />
                  </button>
                  <label style={{ display: "flex", alignItems: "center", gap: "4px", fontSize: "10px", color: "rgba(255,255,255,0.5)", cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={autoRefreshScreen}
                      onChange={(e) => setAutoRefreshScreen(e.target.checked)}
                    />
                    <span>Live (3s)</span>
                  </label>
                </div>
              </div>

              {/* Click Mode Selector */}
              <div style={{ display: "flex", gap: "6px", background: "rgba(0,0,0,0.4)", padding: "4px", borderRadius: "8px", border: "1px solid rgba(255,255,255,0.08)" }}>
                <button
                  type="button"
                  onClick={() => setClickMode("single")}
                  style={{
                    flex: 1,
                    padding: "5px 8px",
                    borderRadius: "6px",
                    border: "none",
                    background: clickMode === "single" ? "rgba(56,189,248,0.25)" : "transparent",
                    color: clickMode === "single" ? "#38bdf8" : "rgba(255,255,255,0.6)",
                    fontSize: "11px",
                    fontWeight: clickMode === "single" ? 700 : 500,
                    cursor: "pointer",
                  }}
                >
                  Left Click
                </button>
                <button
                  type="button"
                  onClick={() => setClickMode("double")}
                  style={{
                    flex: 1,
                    padding: "5px 8px",
                    borderRadius: "6px",
                    border: "none",
                    background: clickMode === "double" ? "rgba(245,158,11,0.25)" : "transparent",
                    color: clickMode === "double" ? "#fbbf24" : "rgba(255,255,255,0.6)",
                    fontSize: "11px",
                    fontWeight: clickMode === "double" ? 700 : 500,
                    cursor: "pointer",
                  }}
                >
                  Double Click
                </button>
                <button
                  type="button"
                  onClick={() => setClickMode("right")}
                  style={{
                    flex: 1,
                    padding: "5px 8px",
                    borderRadius: "6px",
                    border: "none",
                    background: clickMode === "right" ? "rgba(239,68,68,0.25)" : "transparent",
                    color: clickMode === "right" ? "#f87171" : "rgba(255,255,255,0.6)",
                    fontSize: "11px",
                    fontWeight: clickMode === "right" ? 700 : 500,
                    cursor: "pointer",
                  }}
                >
                  Right Click
                </button>
              </div>

              {screenPreviewUrl ? (
                <div
                  onClick={handleScreenClick}
                  onTouchStart={handleScreenTouch}
                  style={{
                    position: "relative",
                    borderRadius: "10px",
                    overflow: "hidden",
                    border: "1px solid rgba(56,189,248,0.3)",
                    cursor: "crosshair",
                    userSelect: "none",
                    boxShadow: "0 8px 24px rgba(0,0,0,0.5)",
                  }}
                >
                  <img
                    ref={screenImgRef}
                    src={screenPreviewUrl}
                    alt="Interactive Desktop Mirror"
                    style={{ width: "100%", height: "auto", display: "block" }}
                  />
                  {/* Click feedback ripples */}
                  {touchRipples.map((r) => (
                    <div
                      key={r.id}
                      style={{
                        position: "absolute",
                        left: r.x - 14,
                        top: r.y - 14,
                        width: "28px",
                        height: "28px",
                        borderRadius: "50%",
                        border: "2px solid #38bdf8",
                        background: "rgba(56,189,248,0.4)",
                        pointerEvents: "none",
                        boxShadow: "0 0 12px #38bdf8",
                      }}
                    />
                  ))}
                  <div
                    style={{
                      position: "absolute",
                      bottom: "8px",
                      right: "8px",
                      background: "rgba(0,0,0,0.7)",
                      backdropFilter: "blur(4px)",
                      padding: "3px 8px",
                      borderRadius: "4px",
                      fontSize: "9px",
                      color: "#38bdf8",
                      border: "1px solid rgba(56,189,248,0.3)",
                    }}
                  >
                    Tap screen to click · {clickMode.toUpperCase()}
                  </div>
                </div>
              ) : (
                <div
                  onClick={() => handleSnapScreen()}
                  style={{ background: "#121522", border: "1px dashed rgba(56,189,248,0.3)", borderRadius: "10px", padding: "28px", textAlign: "center", cursor: "pointer" }}
                >
                  <Camera size={26} color="#38bdf8" style={{ margin: "0 auto 8px" }} />
                  <div style={{ fontSize: "13px", fontWeight: 600, color: "#ffffff" }}>Tap to Stream Desktop Screen</div>
                  <div style={{ fontSize: "10.5px", color: "rgba(255,255,255,0.4)", marginTop: "3px" }}>Enables direct touch-to-click remote control</div>
                </div>
              )}
            </div>

            {/* Quick Virtual Keyboard Bar */}
            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              <span style={{ fontSize: "11px", fontWeight: 700, color: "rgba(255,255,255,0.6)" }}>Quick Hotkeys:</span>
              <div style={{ display: "flex", gap: "6px", overflowX: "auto", paddingBottom: "2px" }}>
                {[
                  { label: "Win", combo: "win" },
                  { label: "Alt+Tab", combo: "alt_tab" },
                  { label: "Win+D", combo: "win+d" },
                  { label: "Ctrl+C", combo: "ctrl+c" },
                  { label: "Ctrl+V", combo: "ctrl+v" },
                  { label: "Ctrl+Z", combo: "ctrl+z" },
                  { label: "Esc", combo: "esc" },
                  { label: "Enter", combo: "enter" },
                  { label: "Backspace", combo: "backspace" },
                  { label: "Tab", combo: "tab" },
                  { label: "Space", combo: "space" },
                  { label: "F5", combo: "f5" },
                  { label: "↑", combo: "up" },
                  { label: "↓", combo: "down" },
                  { label: "←", combo: "left" },
                  { label: "→", combo: "right" },
                ].map((k) => (
                  <button
                    key={k.label}
                    type="button"
                    onClick={() => sendAction({ action: "hotkey", hotkey: k.combo })}
                    style={{
                      background: "#161928",
                      border: "1px solid rgba(255,255,255,0.12)",
                      color: "#ffffff",
                      padding: "6px 10px",
                      borderRadius: "6px",
                      fontSize: "11px",
                      fontWeight: 600,
                      whiteSpace: "nowrap",
                      cursor: "pointer",
                    }}
                  >
                    {k.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Remote code execution (exec_py) was removed: the control policy
                hard-blocks arbitrary scripts from device sessions, so this panel
                could never execute and only advertised a capability that does
                not exist. */}
          </div>
        )}

        {/* ─────────────── TAB 5: TRACKPAD & HARDWARE CONTROL ─────────────── */}
        {mobileTab === "trackpad" && (
          <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
            {/* Quick Macro Bar */}
            <div style={{ display: "flex", gap: "8px", overflowX: "auto", paddingBottom: "4px" }}>
              <button
                type="button"
                onClick={() => sendAction({ action: "new_tab" })}
                style={{ background: "rgba(239,68,68,0.15)", border: "1px solid rgba(239,68,68,0.3)", padding: "6px 12px", borderRadius: "6px", color: "#ef4444", fontSize: "11px", fontWeight: 700, whiteSpace: "nowrap", cursor: "pointer" }}
              >
                + New Tab
              </button>
              <button
                type="button"
                onClick={() => handleSnapScreen()}
                style={{ background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)", padding: "6px 12px", borderRadius: "6px", color: "#ffffff", fontSize: "11px", whiteSpace: "nowrap", cursor: "pointer" }}
              >
                Snap Screen
              </button>
              <button
                type="button"
                onClick={() => sendAction({ action: "hotkey", hotkey: "alt_tab" })}
                style={{ background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)", padding: "6px 12px", borderRadius: "6px", color: "#ffffff", fontSize: "11px", whiteSpace: "nowrap", cursor: "pointer" }}
              >
                Alt+Tab
              </button>
            </div>

            {/* Virtual Touchpad Surface */}
            <div
              onTouchStart={handleTouchStart}
              onTouchMove={handleTouchMove}
              onTouchEnd={handleTouchEnd}
              style={{
                height: "260px",
                background: "linear-gradient(135deg, #131522 0%, #0c0e18 100%)",
                borderRadius: "16px",
                border: "1px solid rgba(255,255,255,0.12)",
                boxShadow: "inset 0 2px 10px rgba(0,0,0,0.6)",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                position: "relative",
                touchAction: "none",
                userSelect: "none",
              }}
            >
              <MousePointer size={28} color="rgba(239,68,68,0.5)" style={{ marginBottom: "8px" }} />
              <span style={{ fontSize: "12px", fontWeight: 500, color: "rgba(255,255,255,0.5)" }}>
                Touchpad: Slide to move · Tap to click
              </span>

              {/* Right Scroll Strip — isolated from the trackpad so strip taps
                  never bubble into a trackpad click. */}
              <div
                onTouchStart={(e) => { e.stopPropagation(); handleTouchStart(e); }}
                onTouchMove={(e) => { e.stopPropagation(); handleScrollTouchMove(e); }}
                onTouchEnd={(e) => { e.stopPropagation(); lastTouchRef.current = null; touchStartRef.current = null; }}
                style={{
                  position: "absolute",
                  right: 0,
                  top: 0,
                  bottom: 0,
                  width: "38px",
                  background: "rgba(255,255,255,0.03)",
                  borderLeft: "1px solid rgba(255,255,255,0.08)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  touchAction: "none",
                }}
              >
                <span style={{ fontSize: "9px", color: "rgba(255,255,255,0.35)", transform: "rotate(90deg)", letterSpacing: "2px" }}>SCROLL</span>
              </div>
            </div>

            {/* Click Buttons */}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
              <button
                type="button"
                onClick={() => sendAction({ action: "click_mouse", button: "left" })}
                style={{ background: "#161928", border: "1px solid rgba(255,255,255,0.1)", borderRadius: "10px", padding: "14px", color: "#ffffff", fontSize: "13px", fontWeight: 600, cursor: "pointer" }}
              >
                Left Click
              </button>
              <button
                type="button"
                onClick={() => sendAction({ action: "click_mouse", button: "right" })}
                style={{ background: "#161928", border: "1px solid rgba(255,255,255,0.1)", borderRadius: "10px", padding: "14px", color: "#ffffff", fontSize: "13px", fontWeight: 600, cursor: "pointer" }}
              >
                Right Click
              </button>
            </div>

            {/* Volume & Media Controls */}
            <div style={{ display: "flex", flexDirection: "column", gap: "8px", background: "#121522", padding: "12px", borderRadius: "12px", border: "1px solid rgba(255,255,255,0.07)" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <span style={{ fontSize: "11px", fontWeight: 700, color: "rgba(255,255,255,0.7)" }}>Media &amp; Sound</span>
                <button
                  type="button"
                  onClick={() => sendAction({ action: "toggle_mute" })}
                  style={{ background: "transparent", border: "none", color: "#f87171", fontSize: "11px", cursor: "pointer", display: "flex", alignItems: "center", gap: "4px" }}
                >
                  <VolumeX size={13} />
                  <span>Mute</span>
                </button>
              </div>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
                <button
                  type="button"
                  onClick={() => sendAction({ action: "volume_step", delta: -10 })}
                  style={{ flex: 1, background: "rgba(255,255,255,0.06)", border: "none", borderRadius: "8px", padding: "10px", color: "#ffffff", cursor: "pointer", fontWeight: 700, fontSize: "12px" }}
                >
                  Vol -
                </button>
                <button
                  type="button"
                  onClick={() => sendAction({ action: "media_key", media: "previous" })}
                  style={{ background: "rgba(255,255,255,0.06)", border: "none", borderRadius: "8px", padding: "10px 14px", color: "#ffffff", cursor: "pointer" }}
                  title="Previous"
                >
                  <SkipBack size={15} />
                </button>
                <button
                  type="button"
                  onClick={() => sendAction({ action: "media_key", media: "toggle" })}
                  style={{ flex: 1.4, background: "linear-gradient(135deg, #ef4444 0%, #dc2626 100%)", border: "none", borderRadius: "8px", padding: "10px", color: "#ffffff", cursor: "pointer", fontWeight: 700, fontSize: "12px", display: "flex", alignItems: "center", justifyContent: "center", gap: "6px" }}
                >
                  <Play size={14} />
                  <span>Play / Pause</span>
                </button>
                <button
                  type="button"
                  onClick={() => sendAction({ action: "media_key", media: "next" })}
                  style={{ background: "rgba(255,255,255,0.06)", border: "none", borderRadius: "8px", padding: "10px 14px", color: "#ffffff", cursor: "pointer" }}
                  title="Next"
                >
                  <SkipForward size={15} />
                </button>
                <button
                  type="button"
                  onClick={() => sendAction({ action: "volume_step", delta: 10 })}
                  style={{ flex: 1, background: "rgba(255,255,255,0.06)", border: "none", borderRadius: "8px", padding: "10px", color: "#ffffff", cursor: "pointer", fontWeight: 700, fontSize: "12px" }}
                >
                  Vol +
                </button>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* ── 3. FIXED BOTTOM NAVIGATION BAR (Zero-Friction Access to Whole OS) ── */}
      <nav
        style={{
          position: "fixed",
          bottom: 0,
          left: 0,
          right: 0,
          height: "64px",
          background: "#0c0e18",
          borderTop: "1px solid rgba(255,255,255,0.1)",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-around",
          zIndex: 100,
          boxShadow: "0 -8px 24px rgba(0,0,0,0.6)",
        }}
      >
        <button
          type="button"
          onClick={() => { triggerHaptic(); setMobileTab("agenda"); }}
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: "3px",
            background: "transparent",
            border: "none",
            color: mobileTab === "agenda" ? "#ef4444" : "rgba(255,255,255,0.45)",
            fontSize: "10px",
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          <LayoutDashboard size={18} />
          <span>Agenda</span>
        </button>

        <button
          type="button"
          onClick={() => { triggerHaptic(); setMobileTab("work"); }}
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: "3px",
            background: "transparent",
            border: "none",
            color: mobileTab === "work" ? "#ef4444" : "rgba(255,255,255,0.45)",
            fontSize: "10px",
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          <Briefcase size={18} />
          <span>Work OS</span>
        </button>

        <button
          type="button"
          onClick={() => { triggerHaptic(); setMobileTab("jarvis"); }}
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: "3px",
            background: "transparent",
            border: "none",
            color: mobileTab === "jarvis" ? "#ef4444" : "rgba(255,255,255,0.45)",
            fontSize: "10px",
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          <Bot size={18} />
          <span>Jarvis</span>
        </button>

        <button
          type="button"
          onClick={() => { triggerHaptic(); setMobileTab("computer"); }}
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: "3px",
            background: "transparent",
            border: "none",
            color: mobileTab === "computer" ? "#ef4444" : "rgba(255,255,255,0.45)",
            fontSize: "10px",
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          <MonitorPlay size={18} />
          <span>Computer</span>
        </button>

        <button
          type="button"
          onClick={() => { triggerHaptic(); setMobileTab("trackpad"); }}
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: "3px",
            background: "transparent",
            border: "none",
            color: mobileTab === "trackpad" ? "#ef4444" : "rgba(255,255,255,0.45)",
            fontSize: "10px",
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          <MousePointer size={18} />
          <span>Trackpad</span>
        </button>
      </nav>
    </div>
  );
}
