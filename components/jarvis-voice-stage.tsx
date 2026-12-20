"use client";
import { DeepWorkAccess } from "@/components/deep-work-access";

// J.A.R.V.I.S. Voice Stage — the full-screen voice command deck. Glass panels,
// a live reactive orb, the six capability modes, real-time pipeline status,
// device control tiles, recent commands and voice settings. Pure presentation:
// every command flows through the same brain and tools as the chat.

import React, { useEffect, useRef, useState } from "react";
import {
  Activity,
  AppWindow,
  Bot,
  BrainCircuit,
  Camera,
  Check,
  Cpu,
  FolderOpen,
  Gauge,
  Globe,
  GraduationCap,
  History,
  Loader2,
  MessagesSquare,
  Mic,
  MicOff,
  Monitor,
  Palette,
  Play,
  Plus,
  Send,
  Smartphone,
  Square,
  Volume2,
  VolumeX,
  Waves,
  X,
  Zap,
} from "lucide-react";
import { controlFetch } from "@/lib/control-fetch";
import styles from "./jarvis-voice-stage.module.css";

export type VoiceStageMode =
  | "general"
  | "deep_work"
  | "creative"
  | "system_control"
  | "learning"
  | "quick_actions";

export type RecentCommand = { text: string; at: number };

export type JarvisVoiceStageProps = {
  open: boolean;
  onClose: () => void;
  // Live pipeline state
  isListening: boolean;
  isRequestingMic: boolean;
  isStreaming: boolean;
  isSpeaking: boolean;
  transcript: string;
  lastReply: string;
  analysisIntent: string | null;
  planSteps: string[];
  activeActivity: string | null;
  speechSupported: boolean;
  // Controls
  onToggleMic: () => void;
  onStopSpeaking: () => void;
  onStopGeneration: () => void;
  onSend: (text: string) => void;
  // Mode
  mode: VoiceStageMode;
  onModeChange: (mode: VoiceStageMode) => void;
  // Voice settings
  continuousVoice: boolean;
  setContinuousVoice: (v: boolean) => void;
  wakeWordEnabled: boolean;
  setWakeWordEnabled: (v: boolean) => void;
  wakeWord: string;
  setWakeWord: (v: string) => void;
  noiseCancellation: boolean;
  setNoiseCancellation: (v: boolean) => void;
  responseStyle: string;
  setResponseStyle: (v: string) => void;
  voiceId: string;
  setVoiceId: (v: string) => void;
  voiceVolume: number;
  setVoiceVolume: (v: number) => void;
  voiceOutputEnabled: boolean;
  setVoiceOutputEnabled: (v: boolean) => void;
  // Device control
  deviceTarget: "computer" | "mobile";
  setDeviceTarget: (target: "computer" | "mobile") => void;
  // Vision
  screenImage: string | null;
  isCapturingScreen: boolean;
  onCaptureScreen: () => void;
  // History
  recentCommands: RecentCommand[];
};

const MODES: Array<{
  id: VoiceStageMode;
  label: string;
  subtitle: string;
  engine: string;
  engineTagline: string;
  icon: React.ComponentType<{ size?: number | string; strokeWidth?: number | string }>;
  chips: string[];
}> = [
  {
    id: "general",
    label: "General Assistant",
    subtitle: "Everyday tasks & control",
    engine: "Journal Engine",
    engineTagline: "Memory-grounded companion — recalls what it knows, acts on the whole PC.",
    icon: MessagesSquare,
    chips: [
      "Open YouTube",
      "Open File Explorer",
      "Search for a file named invoice.pdf",
      "What time is it",
      "Take a screenshot",
      "Start a deep work mission while I'm out",
    ],
  },
  {
    id: "deep_work",
    label: "Deep Work",
    subtitle: "Think, research & write",
    engine: "Deep Work Engine",
    engineTagline: "Frame → research → draft → refine → save to Documents/Jarvis.",
    icon: BrainCircuit,
    chips: [
      "Write an essay on the future of AI and save it to my files",
      "Research recent papers on multi-agent systems",
      "Deep dive the latest AI safety debate and save a report",
      "Analyze this PC's CPU and memory headroom",
      "Run a deep work mission while I'm away",
    ],
  },
  {
    id: "creative",
    label: "Creative",
    subtitle: "Ideas, writing, design",
    engine: "Creative Studio",
    engineTagline: "Ideate → draft → polish pipeline with optional file delivery.",
    icon: Palette,
    chips: [
      "Write a short sci-fi story about a desktop AI and save it",
      "Write a poem about artificial intelligence",
      "Brainstorm names for my AI startup",
      "Draft a launch tweet for Agentic OS",
      "Run a creative production mission while I'm out",
    ],
  },
  {
    id: "system_control",
    label: "System Control",
    subtitle: "PC / Mobile automation",
    engine: "Actuation Engine",
    engineTagline: "Deterministic one-command-one-action control of PC and phone.",
    icon: Cpu,
    chips: [
      "Set volume to 40",
      "Minimize all windows",
      "Open Task Manager",
      "Open YouTube on my phone",
      "Manage my computer while I'm out",
    ],
  },
  {
    id: "learning",
    label: "Learning",
    subtitle: "Tutoring & skill teaching",
    engine: "Skill Engine",
    engineTagline: "Teaches you — and learns your workflows, then replays them on command.",
    icon: GraduationCap,
    chips: [
      "Explain how neural networks learn",
      "Teach me Python decorators with examples",
      "What is a TCP handshake, step by step?",
      "Quiz me on cybersecurity fundamentals",
      "Build me a full study pack while I'm out",
    ],
  },
  {
    id: "quick_actions",
    label: "Quick Actions",
    subtitle: "Fast commands & shortcuts",
    engine: "Fast Path Engine",
    engineTagline: "Deterministic fast paths only — one action, one sentence, zero deliberation.",
    icon: Zap,
    chips: [
      "Mute",
      "New tab",
      "Next tab",
      "Zoom in",
      "Start a deep work mission",
    ],
  },
];

const COMPUTER_TILES: Array<{ label: string; icon: React.ComponentType<{ size?: number | string; strokeWidth?: number | string }>; command: string }> = [
  { label: "Open Apps", icon: AppWindow, command: "open Google Chrome" },
  { label: "Files & Folders", icon: FolderOpen, command: "open the Downloads folder" },
  { label: "Web & Search", icon: Globe, command: "search the web for latest AI news" },
  { label: "System Control", icon: Cpu, command: "check system status" },
  { label: "Screenshots", icon: Camera, command: "take a screenshot" },
  { label: "Automation", icon: Zap, command: "open Notepad and type Hello from Jarvis" },
];

const MOBILE_TILES: Array<{ label: string; icon: React.ComponentType<{ size?: number | string; strokeWidth?: number | string }>; command: string }> = [
  { label: "Phone Status", icon: Smartphone, command: "check my phone status" },
  { label: "Open App", icon: AppWindow, command: "open YouTube on my phone" },
  { label: "Web", icon: Globe, command: "open https://www.google.com on my phone" },
  { label: "Screenshot", icon: Camera, command: "take a phone screenshot" },
  { label: "Home", icon: Bot, command: "go home on my phone" },
  { label: "Type", icon: Zap, command: "type hello from Jarvis on my phone" },
];

const VOICE_CHOICES: Array<{ id: string; label: string }> = [
  { id: "en-US-ChristopherNeural", label: "Astra (High) — Executive" },
  { id: "en-US-GuyNeural", label: "Nova — News Anchor" },
  { id: "en-US-JennyNeural", label: "Iris — Warm & Friendly" },
  { id: "browser", label: "Browser Voice (system)" },
];

const STYLE_CHOICES: Array<{ id: string; label: string }> = [
  { id: "professional", label: "Professional" },
  { id: "concise", label: "Concise" },
  { id: "witty", label: "Witty" },
];

type StageTab = "chat" | "voice" | "vision" | "files" | "automation";

function timeAgo(at: number): string {
  const diff = Math.max(0, Date.now() - at);
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "just now";
  if (mins === 1) return "1 min ago";
  if (mins < 60) return `${mins} mins ago`;
  const hours = Math.floor(mins / 60);
  if (hours === 1) return "1 hr ago";
  if (hours < 24) return `${hours} hrs ago`;
  return `${Math.floor(hours / 24)} d ago`;
}

export function JarvisVoiceStage(props: JarvisVoiceStageProps) {
  const {
    open, onClose,
    isListening, isRequestingMic, isStreaming, isSpeaking,
    transcript, lastReply, analysisIntent, planSteps, activeActivity,
    speechSupported,
    onToggleMic, onStopSpeaking, onStopGeneration, onSend,
    mode, onModeChange,
    continuousVoice, setContinuousVoice,
    wakeWordEnabled, setWakeWordEnabled,
    wakeWord, setWakeWord,
    noiseCancellation, setNoiseCancellation,
    responseStyle, setResponseStyle,
    voiceId, setVoiceId,
    voiceVolume, setVoiceVolume,
    voiceOutputEnabled, setVoiceOutputEnabled,
    deviceTarget, setDeviceTarget,
    screenImage, isCapturingScreen, onCaptureScreen,
    recentCommands,
  } = props;

  const [tab, setTab] = useState<StageTab>("voice");
  const [chatDraft, setChatDraft] = useState("");
  const [fileQuery, setFileQuery] = useState("");

  // --- Learning mode: teach-task state ---------------------------------------
  type LearnedTask = { id: string; name: string; triggerPhrase: string; steps?: unknown[] };
  const [teachOpen, setTeachOpen] = useState(false);
  const [teachName, setTeachName] = useState("");
  const [teachTrigger, setTeachTrigger] = useState("");
  const [teachSteps, setTeachSteps] = useState<string[]>([""]);
  const [teachShots, setTeachShots] = useState<Record<number, string>>({});
  const [teachBusy, setTeachBusy] = useState(false);
  const [teachMsg, setTeachMsg] = useState<string | null>(null);
  const [learnedTasks, setLearnedTasks] = useState<LearnedTask[]>([]);

  // Load the operator's taught routines whenever Learning mode is on stage.
  useEffect(() => {
    if (!open || mode !== "learning") return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await controlFetch("/api/jarvis/taught-tasks?limit=8");
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled && Array.isArray(data.tasks)) setLearnedTasks(data.tasks);
      } catch {
        // The skills panel is optional chrome; the tutor chat works without it.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, mode]);

  const captureStepShot = async (index: number) => {
    try {
      const res = await controlFetch("/api/system", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "screenshot", label: `teach_step_${index + 1}` }),
      });
      if (!res.ok) return;
      const data = await res.json();
      if (data?.screenshot?.url) {
        setTeachShots((prev) => ({ ...prev, [index]: data.screenshot.url }));
      }
    } catch {
      // Capture is optional documentation for the step.
    }
  };

  const submitTaughtTask = async () => {
    if (teachBusy) return;
    const steps = teachSteps.map((s) => s.trim()).filter(Boolean);
    if (!teachName.trim() || !teachTrigger.trim() || !steps.length) {
      setTeachMsg("Name, trigger phrase and at least one step are required.");
      return;
    }
    setTeachBusy(true);
    setTeachMsg(null);
    try {
      const res = await controlFetch("/api/jarvis/taught-tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: teachName.trim(),
          triggerPhrase: teachTrigger.trim(),
          description: "Taught from the Voice Stage Learning mode.",
          steps: steps.map((instruction, i) => ({
            id: `step_${i + 1}`,
            instruction,
            ...(teachShots[i] ? { args: { screenshotUrl: teachShots[i] } } : {}),
          })),
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok) {
        setTeachMsg(`Learned. Say "${teachTrigger.trim()}" any time and I'll run it.`);
        setTeachName("");
        setTeachTrigger("");
        setTeachSteps([""]);
        setTeachShots({});
        const listRes = await controlFetch("/api/jarvis/taught-tasks?limit=8");
        if (listRes.ok) {
          const ld = await listRes.json();
          if (Array.isArray(ld.tasks)) setLearnedTasks(ld.tasks);
        }
      } else {
        setTeachMsg(data?.error || `Saving failed (HTTP ${res.status}).`);
      }
    } catch {
      setTeachMsg("Saving failed — the host is unreachable.");
    } finally {
      setTeachBusy(false);
    }
  };

  // --- Live microphone level (feeds the orb + meter) -------------------------
  const micLevelRef = useRef(0);
  const noiseCancellationRef = useRef(noiseCancellation);
  const openRef = useRef(open);

  useEffect(() => {
    noiseCancellationRef.current = noiseCancellation;
  }, [noiseCancellation]);

  useEffect(() => {
    openRef.current = open;
  }, [open]);

  useEffect(() => {
    if (!open) {
      micLevelRef.current = 0;
      return;
    }
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;
    let raf = 0;
    let cancelled = false;

    const start = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: noiseCancellationRef.current,
            noiseSuppression: noiseCancellationRef.current,
            autoGainControl: noiseCancellationRef.current,
          },
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        ctx = new AudioCtx();
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        source.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);
        const tick = () => {
          if (!openRef.current) return;
          analyser.getByteFrequencyData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
          micLevelRef.current = Math.min(1, Math.sqrt(sum / data.length) / 90);
          raf = requestAnimationFrame(tick);
        };
        tick();
      } catch {
        micLevelRef.current = 0; // meter is best-effort; STT has its own permission flow
      }
    };
    void start();

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      if (ctx) { try { void ctx.close(); } catch {} }
      if (stream) stream.getTracks().forEach((t) => t.stop());
    };
  }, [open, noiseCancellation]);

  // --- Reactive orb canvas ----------------------------------------------------
  const orbCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const waveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const statusWaveRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef({ isListening: false, isSpeaking: false, isStreaming: false });

  useEffect(() => {
    stateRef.current = { isListening, isSpeaking, isStreaming };
  }, [isListening, isSpeaking, isStreaming]);

  useEffect(() => {
    if (!open) return;
    const orb = orbCanvasRef.current;
    if (!orb) return;
    const orbCtx = orb.getContext("2d");
    if (!orbCtx) return;

    let raf = 0;
    let t = 0;
    const bars = new Array(48).fill(0).map(() => Math.random());
    const statusBars = new Array(48).fill(0).map(() => Math.random());

    const palette = () => {
      const s = stateRef.current;
      if (s.isListening) return { core: "#38d6ff", glow: "56, 214, 255", accent: "151, 71, 255" };
      if (s.isSpeaking) return { core: "#12d8c7", glow: "18, 216, 199", accent: "56, 214, 255" };
      if (s.isStreaming) return { core: "#f2b821", glow: "242, 184, 33", accent: "255, 106, 61" };
      return { core: "#1bc5ea", glow: "27, 197, 234", accent: "42, 155, 255" };
    };

    const render = () => {
      t += 0.016;
      const s = stateRef.current;
      const p = palette();
      const level = micLevelRef.current;
      const amp = s.isSpeaking ? 0.9 : s.isListening ? 0.35 + level * 1.5 : s.isStreaming ? 0.55 : 0.16;

      // Orb
      const w = orb.width, h = orb.height, cx = w / 2, cy = h / 2;
      orbCtx.clearRect(0, 0, w, h);

      // Rotating dashed rings
      for (const [radius, speed, dash, alpha] of [
        [w * 0.36, 0.35, [2, 14], 0.5],
        [w * 0.42, -0.22, [1, 9], 0.35],
        [w * 0.47, 0.12, [1, 22], 0.22],
      ] as const) {
        orbCtx.beginPath();
        orbCtx.setLineDash(dash as unknown as number[]);
        orbCtx.lineDashOffset = t * speed * 60;
        orbCtx.arc(cx, cy, radius, 0, Math.PI * 2);
        orbCtx.strokeStyle = `rgba(${p.glow}, ${alpha})`;
        orbCtx.lineWidth = 1.4;
        orbCtx.stroke();
      }
      orbCtx.setLineDash([]);

      // Radial waveform — bars around the core
      const barsCount = 64;
      for (let i = 0; i < barsCount; i++) {
        const angle = (i / barsCount) * Math.PI * 2 + t * 0.12;
        const noise = Math.sin(t * 3 + i * 0.6) * 0.5 + Math.sin(t * 7.3 + i * 1.7) * 0.3;
        const len = w * (0.05 + Math.abs(noise) * amp * 0.16 + level * w * 0.05);
        const inner = w * 0.22;
        const x1 = cx + Math.cos(angle) * inner;
        const y1 = cy + Math.sin(angle) * inner;
        const x2 = cx + Math.cos(angle) * (inner + len);
        const y2 = cy + Math.sin(angle) * (inner + len);
        orbCtx.beginPath();
        orbCtx.moveTo(x1, y1);
        orbCtx.lineTo(x2, y2);
        orbCtx.strokeStyle = `rgba(${i % 2 ? p.glow : p.accent}, ${0.35 + Math.abs(noise) * 0.5})`;
        orbCtx.lineWidth = 2;
        orbCtx.lineCap = "round";
        orbCtx.stroke();
      }

      // Core sphere
      const coreR = w * (0.15 + Math.sin(t * 2) * 0.006 + level * 0.02);
      const grad = orbCtx.createRadialGradient(cx, cy, coreR * 0.1, cx, cy, coreR);
      grad.addColorStop(0, "rgba(200, 246, 255, 0.95)");
      grad.addColorStop(0.35, `rgba(${p.glow}, 0.55)`);
      grad.addColorStop(0.8, `rgba(${p.glow}, 0.12)`);
      grad.addColorStop(1, `rgba(${p.glow}, 0)`);
      orbCtx.beginPath();
      orbCtx.arc(cx, cy, coreR, 0, Math.PI * 2);
      orbCtx.fillStyle = grad;
      orbCtx.fill();
      orbCtx.beginPath();
      orbCtx.arc(cx, cy, coreR * 0.55, 0, Math.PI * 2);
      orbCtx.strokeStyle = `rgba(${p.glow}, 0.8)`;
      orbCtx.lineWidth = 1.6;
      orbCtx.stroke();

      // Linear waveforms (voice pad + status card)
      const drawWave = (canvas: HTMLCanvasElement | null, history: number[]) => {
        const ctx = canvas?.getContext("2d");
        if (!ctx) return;
        const ww = canvas!.width, wh = canvas!.height;
        ctx.clearRect(0, 0, ww, wh);
        const bw = ww / history.length;
        for (let i = 0; i < history.length; i++) {
          history[i] = history[i] * 0.82
            + Math.abs(Math.sin(t * (s.isListening || s.isSpeaking ? 6 : 2) + i * 0.55)) * (amp + level) * 0.35;
          const barH = Math.max(2, Math.min(wh, history[i] * wh));
          ctx.fillStyle = `rgba(${p.glow}, ${0.35 + history[i] * 0.6})`;
          ctx.fillRect(i * bw + bw * 0.22, (wh - barH) / 2, bw * 0.56, barH);
        }
      };
      drawWave(waveCanvasRef.current, bars);
      drawWave(statusWaveRef.current, statusBars);

      raf = requestAnimationFrame(render);
    };
    render();
    return () => cancelAnimationFrame(raf);
  }, [open]);

  // --- Derived -----------------------------------------------------------------
  const modeSpec = MODES.find((m) => m.id === mode) || MODES[0];
  const tiles = deviceTarget === "computer" ? COMPUTER_TILES : MOBILE_TILES;
  const micActive = isListening || isRequestingMic;

  const statusLine = isListening
    ? "I'm Listening, Sir."
    : isRequestingMic
    ? "Opening the microphone…"
    : isStreaming
    ? "Working on it, Sir…"
    : isSpeaking
    ? "Speaking — tap the orb to interrupt"
    : "Tap to Speak, or say the wake word";

  const subLine = isListening
    ? "Speak naturally or give a command"
    : isStreaming
    ? (analysisIntent ? `Analysis: ${analysisIntent}` : "Analyzing the request…")
    : isSpeaking
    ? "Barge in any time — just start talking"
    : `Mode: ${modeSpec.label}`;

  const send = (text: string) => {
    const clean = text.trim();
    if (!clean) return;
    onSend(clean);
  };

  if (!open) return null;

  return (
    <div className={styles.stage} role="dialog" aria-modal="true" aria-label="J.A.R.V.I.S. Voice Stage">
      <div className={styles.glowA} aria-hidden="true" />
      <div className={styles.glowB} aria-hidden="true" />
      <div className={styles.grid} aria-hidden="true" />

      {/* Header */}
      <header className={styles.header}>
        <div className={styles.headerLeft}>
          <div className={styles.headerMicBadge} data-active={micActive}>
            {micActive ? <Mic size={15} /> : <MicOff size={15} />}
          </div>
          <div>
            <div className={styles.headerTitle}>
              J.A.R.V.I.S. <span className={styles.activePill}><Check size={10} /> ACTIVE</span>
            </div>
            <div className={styles.headerSub}>{modeSpec.engine} · {modeSpec.subtitle}</div>
          </div>
        </div>
        <div className={styles.headerRight}>
          <DeepWorkAccess source="voice" />
          <span className={styles.statusPill} data-state={isStreaming ? "busy" : micActive ? "listening" : isSpeaking ? "speaking" : "idle"}>
            <span className={styles.statusDot} />
            {isStreaming ? "Processing" : micActive ? "Listening" : isSpeaking ? "Speaking" : "Ready to assist"}
          </span>
          <button type="button" className={styles.closeBtn} onClick={onClose} aria-label="Leave the Voice Stage">
            <X size={16} />
          </button>
        </div>
      </header>

      {/* Three-column deck */}
      <div className={styles.deck}>
        {/* Left column */}
        <aside className={styles.leftCol}>
          <section className={styles.panel}>
            <div className={styles.panelTitle}><Activity size={13} /> VOICE MODE</div>
            <div className={styles.modeList}>
              {MODES.map((m) => {
                const Icon = m.icon;
                const activeMode = m.id === mode;
                return (
                  <button
                    key={m.id}
                    type="button"
                    className={`${styles.modeCard} ${activeMode ? styles.modeCardActive : ""}`}
                    onClick={() => onModeChange(m.id)}
                  >
                    <span className={styles.modeIcon}><Icon size={16} /></span>
                    <span className={styles.modeText}>
                      <span className={styles.modeLabel}>{m.label}</span>
                      <span className={styles.modeEngine}>{m.engine}</span>
                      <span className={styles.modeSubtitle}>{m.subtitle}</span>
                    </span>
                    {activeMode && <Check size={15} className={styles.modeCheck} />}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Learning mode — the Skill Engine's teach/record surface */}
          {mode === "learning" && (
            <section className={styles.panel}>
              <div className={styles.panelTitleRow}>
                <span className={styles.panelTitle}><GraduationCap size={13} /> LEARNED SKILLS</span>
                <button type="button" className={styles.textBtn} onClick={() => setTeachOpen((v) => !v)}>
                  <Plus size={12} /> Teach Task
                </button>
              </div>

              {teachMsg && <p className={styles.teachMsg}>{teachMsg}</p>}

              {teachOpen && (
                <form
                  className={styles.teachForm}
                  onSubmit={(e) => {
                    e.preventDefault();
                    void submitTaughtTask();
                  }}
                >
                  <input
                    className={styles.teachInput}
                    value={teachName}
                    onChange={(e) => setTeachName(e.target.value)}
                    placeholder="Task name — e.g. Morning routine"
                    maxLength={60}
                  />
                  <input
                    className={styles.teachInput}
                    value={teachTrigger}
                    onChange={(e) => setTeachTrigger(e.target.value)}
                    placeholder="Trigger phrase — e.g. start my morning"
                    maxLength={60}
                  />
                  {teachSteps.map((step, i) => (
                    <div key={`step-${i}`} className={styles.teachStepRow}>
                      <input
                        className={styles.teachInput}
                        value={step}
                        onChange={(e) => setTeachSteps((prev) => prev.map((s, j) => (j === i ? e.target.value : s)))}
                        placeholder={`Step ${i + 1} — e.g. open youtube`}
                        maxLength={160}
                      />
                      <button
                        type="button"
                        className={styles.teachShotBtn}
                        onClick={() => void captureStepShot(i)}
                        aria-label={`Capture screen for step ${i + 1}`}
                        title="Capture the screen as documentation for this step"
                      >
                        {teachShots[i] ? <img src={teachShots[i]} alt="" className={styles.teachShot} /> : <Camera size={13} />}
                      </button>
                      {teachSteps.length > 1 && (
                        <button
                          type="button"
                          className={styles.teachStepRemove}
                          onClick={() => {
                            setTeachSteps((prev) => prev.filter((_, j) => j !== i));
                            setTeachShots((prev) => {
                              const next = { ...prev };
                              delete next[i];
                              return next;
                            });
                          }}
                          aria-label="Remove step"
                        >
                          <X size={12} />
                        </button>
                      )}
                    </div>
                  ))}
                  <div className={styles.teachFormActions}>
                    {teachSteps.length < 8 && (
                      <button type="button" className={styles.teachAddStep} onClick={() => setTeachSteps((prev) => [...prev, ""])}>
                        <Plus size={12} /> Add step
                      </button>
                    )}
                    <button type="submit" className={styles.teachSave} disabled={teachBusy}>
                      {teachBusy ? <Loader2 size={13} className={styles.spin} /> : <Check size={13} />} Save skill
                    </button>
                  </div>
                </form>
              )}

              {learnedTasks.length > 0 ? (
                <ul className={styles.learnedList}>
                  {learnedTasks.slice(0, 6).map((t) => (
                    <li key={t.id}>
                      <button type="button" className={styles.learnedItem} onClick={() => send(`run ${t.triggerPhrase}`)} title={`Run "${t.name}"`}>
                        <span className={styles.learnedName}>{t.name}</span>
                        <span className={styles.learnedTrigger}>&ldquo;{t.triggerPhrase}&rdquo; · {t.steps?.length || 0} steps</span>
                        <Play size={13} className={styles.learnedRun} />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                !teachOpen && (
                  <p className={styles.emptyNote}>
                    Teach a workflow once — Jarvis records the steps and replays them whenever you say the trigger phrase. For click-by-click screen recording, use the Control tab&rsquo;s skill recorder.
                  </p>
                )
              )}
            </section>
          )}

          <section className={styles.panel}>
            <div className={styles.panelTitle}><History size={13} /> RECENT COMMANDS</div>
            {recentCommands.length === 0 ? (
              <p className={styles.emptyNote}>Commands you give will appear here for one-tap replay.</p>
            ) : (
              <ul className={styles.recentList}>
                {recentCommands.slice(0, 6).map((cmd, i) => (
                  <li key={`${cmd.at}-${i}`}>
                    <button type="button" className={styles.recentItem} onClick={() => send(cmd.text)} title="Run again">
                      <span className={styles.recentText}>{cmd.text}</span>
                      <span className={styles.recentTime}>{timeAgo(cmd.at)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>

        {/* Center column */}
        <main className={styles.centerCol}>
          <div className={styles.orbWrap}>
            <canvas ref={orbCanvasRef} width={560} height={560} className={styles.orbCanvas} aria-hidden="true" />
            <button
              type="button"
              className={styles.orbButton}
              onClick={onToggleMic}
              aria-label={micActive ? "Stop the microphone" : "Start the microphone"}
            >
              {micActive ? <MicOff size={30} /> : <Mic size={30} />}
            </button>
            <div className={styles.orbCaption}>
              <h1 className={styles.statusHeadline}>{statusLine}</h1>
              <p className={styles.statusSub}>{subLine}</p>
            </div>
          </div>

          {(activeActivity || isStreaming) && (
            <div className={styles.workingLine}>
              <Loader2 size={13} className={styles.spin} />
              {activeActivity || "Executing…"}
            </div>
          )}

          <div className={styles.trySay}>
            <span className={styles.trySayLabel}>Try saying</span>
            <div className={styles.chipRow}>
              {modeSpec.chips.map((chip) => (
                <button key={chip} type="button" className={styles.chip} onClick={() => send(chip)}>
                  {chip}
                </button>
              ))}
            </div>
          </div>

          {/* Bottom composer card */}
          <section className={styles.composer}>
            <div className={styles.composerTabs} role="tablist">
              {(["chat", "voice", "vision", "files", "automation"] as StageTab[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  role="tab"
                  aria-selected={tab === t}
                  className={`${styles.composerTab} ${tab === t ? styles.composerTabActive : ""}`}
                  onClick={() => {
                    setTab(t);
                    if (t === "vision") onCaptureScreen();
                  }}
                >
                  {t === "chat" && <MessagesSquare size={13} />}
                  {t === "voice" && <Waves size={13} />}
                  {t === "vision" && <Camera size={13} />}
                  {t === "files" && <FolderOpen size={13} />}
                  {t === "automation" && <Zap size={13} />}
                  {t.charAt(0).toUpperCase() + t.slice(1)}
                </button>
              ))}
            </div>

            {tab === "chat" && (
              <form
                className={styles.composerBody}
                onSubmit={(e) => {
                  e.preventDefault();
                  send(chatDraft);
                  setChatDraft("");
                }}
              >
                <input
                  className={styles.composerInput}
                  value={chatDraft}
                  onChange={(e) => setChatDraft(e.target.value)}
                  placeholder={`Type a command — ${modeSpec.label.toLowerCase()} is listening…`}
                  maxLength={2000}
                />
                <button type="submit" className={styles.sendBtn} disabled={!chatDraft.trim()} aria-label="Send command">
                  <Send size={15} />
                </button>
              </form>
            )}

            {tab === "voice" && (
              <div className={styles.composerBody}>
                <div className={styles.voicePad}>
                  <button
                    type="button"
                    className={`${styles.bigMic} ${micActive ? styles.bigMicActive : ""}`}
                    onClick={onToggleMic}
                    aria-label={micActive ? "Stop the microphone" : "Start the microphone"}
                  >
                    {micActive ? <MicOff size={24} /> : <Mic size={24} />}
                  </button>
                  <div className={styles.voicePadText}>
                    <strong>{micActive ? "Listening…" : "Tap to Speak"}</strong>
                    <span>{wakeWordEnabled ? `or say “${wakeWord}” to start` : "or enable the wake word in settings"}</span>
                  </div>
                  <canvas ref={waveCanvasRef} width={220} height={44} className={styles.waveCanvas} aria-hidden="true" />
                  <button
                    type="button"
                    className={styles.stopBtn}
                    onClick={isStreaming ? onStopGeneration : onStopSpeaking}
                    disabled={!isSpeaking && !isStreaming}
                  >
                    <Square size={13} /> {isStreaming ? "Stop" : "Mute"}
                  </button>
                </div>
              </div>
            )}

            {tab === "vision" && (
              <div className={styles.composerBody}>
                <div className={styles.visionPad}>
                  <div className={styles.visionFrame}>
                    {screenImage ? (
                      <img src={screenImage} alt="Live screen capture" className={styles.visionImage} />
                    ) : (
                      <div className={styles.visionEmpty}>
                        <Camera size={22} />
                        <span>{isCapturingScreen ? "Capturing…" : "No frame captured yet"}</span>
                      </div>
                    )}
                  </div>
                  <button type="button" className={styles.ghostBtn} onClick={onCaptureScreen} disabled={isCapturingScreen}>
                    {isCapturingScreen ? <Loader2 size={14} className={styles.spin} /> : <Camera size={14} />}
                    Capture screen
                  </button>
                </div>
              </div>
            )}

            {tab === "files" && (
              <form
                className={styles.composerBody}
                onSubmit={(e) => {
                  e.preventDefault();
                  send(`find and open ${fileQuery}`);
                  setFileQuery("");
                }}
              >
                <input
                  className={styles.composerInput}
                  value={fileQuery}
                  onChange={(e) => setFileQuery(e.target.value)}
                  placeholder="Find and open a file or folder — e.g. invoice.pdf"
                  maxLength={200}
                />
                <button type="submit" className={styles.sendBtn} disabled={!fileQuery.trim()} aria-label="Find file">
                  <FolderOpen size={15} />
                </button>
              </form>
            )}

            {tab === "automation" && (
              <div className={styles.composerBody}>
                <div className={styles.tileGrid}>
                  {tiles.map((tile) => {
                    const Icon = tile.icon;
                    return (
                      <button key={tile.label} type="button" className={styles.tile} onClick={() => send(tile.command)}>
                        <Icon size={17} />
                        <span>{tile.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </section>
        </main>

        {/* Right column */}
        <aside className={styles.rightCol}>
          <section className={styles.panel}>
            <div className={styles.panelTitle}><Gauge size={13} /> REAL-TIME STATUS</div>
            <canvas ref={statusWaveRef} width={260} height={44} className={styles.statusWave} aria-hidden="true" />
            <div className={styles.statusCards}>
              <div className={styles.statusCard} data-active={micActive}>
                <Mic size={15} />
                <span>Voice Input</span>
                <em>{micActive ? "Active" : "Standby"}</em>
              </div>
              <div className={styles.statusCard} data-active={Boolean(transcript)}>
                <Waves size={15} />
                <span>Speech-to-Text</span>
                <em>{transcript ? "Hearing you" : speechSupported ? "Ready" : "Unavailable"}</em>
              </div>
              <div className={styles.statusCard} data-active={isStreaming}>
                {isStreaming ? <Loader2 size={15} className={styles.spin} /> : <BrainCircuit size={15} />}
                <span>AI Thinking</span>
                <em>{isStreaming ? (analysisIntent ? analysisIntent.slice(0, 26) : "Processing") : "Idle"}</em>
              </div>
            </div>
            {planSteps.length > 0 && (
              <ol className={styles.planList}>
                {planSteps.slice(0, 4).map((step, i) => (
                  <li key={`${i}-${step.slice(0, 12)}`}>{step}</li>
                ))}
              </ol>
            )}
          </section>

          <section className={styles.panel}>
            <div className={styles.panelTitleRow}>
              <span className={styles.panelTitle}><Monitor size={13} /> DEVICE CONTROL</span>
              <div className={styles.deviceSwitch}>
                <button
                  type="button"
                  className={deviceTarget === "computer" ? styles.deviceSwitchActive : ""}
                  onClick={() => setDeviceTarget("computer")}
                >
                  <Monitor size={12} /> Computer
                </button>
                <button
                  type="button"
                  className={deviceTarget === "mobile" ? styles.deviceSwitchActive : ""}
                  onClick={() => setDeviceTarget("mobile")}
                >
                  <Smartphone size={12} /> Mobile
                </button>
              </div>
            </div>
            <div className={styles.tileGrid}>
              {tiles.map((tile) => {
                const Icon = tile.icon;
                return (
                  <button key={tile.label} type="button" className={styles.tile} onClick={() => send(tile.command)}>
                    <Icon size={17} />
                    <span>{tile.label}</span>
                  </button>
                );
              })}
            </div>
          </section>

          <section className={styles.panel}>
            <div className={styles.panelTitleRow}>
              <span className={styles.panelTitle}><Volume2 size={13} /> VOICE SETTINGS</span>
              <button type="button" className={styles.textBtn} onClick={() => setVoiceVolume(100)}>Reset</button>
            </div>

            <label className={styles.settingRow}>
              <span className={styles.settingName}><Mic size={13} /> Volume</span>
              <input
                type="range"
                min={0}
                max={100}
                value={voiceVolume}
                onChange={(e) => setVoiceVolume(Number(e.target.value))}
                className={styles.range}
              />
              <span className={styles.settingValue}>{voiceVolume}%</span>
            </label>

            <div className={styles.settingRow}>
              <span className={styles.settingName}><Waves size={13} /> Voice replies</span>
              <button
                type="button"
                role="switch"
                aria-checked={voiceOutputEnabled}
                className={`${styles.switch} ${voiceOutputEnabled ? styles.switchOn : ""}`}
                onClick={() => setVoiceOutputEnabled(!voiceOutputEnabled)}
              >
                <span className={styles.switchKnob} />
              </button>
            </div>

            <div className={styles.settingRow}>
              <span className={styles.settingName}><Zap size={13} /> Hands-free</span>
              <button
                type="button"
                role="switch"
                aria-checked={continuousVoice}
                className={`${styles.switch} ${continuousVoice ? styles.switchOn : ""}`}
                onClick={() => setContinuousVoice(!continuousVoice)}
              >
                <span className={styles.switchKnob} />
              </button>
            </div>

            <label className={styles.settingRow}>
              <span className={styles.settingName}><Bot size={13} /> Wake word</span>
              <button
                type="button"
                role="switch"
                aria-checked={wakeWordEnabled}
                className={`${styles.switch} ${wakeWordEnabled ? styles.switchOn : ""}`}
                onClick={() => setWakeWordEnabled(!wakeWordEnabled)}
              >
                <span className={styles.switchKnob} />
              </button>
              <input
                className={styles.inlineInput}
                value={wakeWord}
                onChange={(e) => setWakeWord(e.target.value.slice(0, 20))}
                aria-label="Wake word"
                placeholder="Jarvis"
                maxLength={20}
              />
            </label>

            <div className={styles.settingRow}>
              <span className={styles.settingName}><Volume2 size={13} /> Noise cancel</span>
              <button
                type="button"
                role="switch"
                aria-checked={noiseCancellation}
                className={`${styles.switch} ${noiseCancellation ? styles.switchOn : ""}`}
                onClick={() => setNoiseCancellation(!noiseCancellation)}
              >
                <span className={styles.switchKnob} />
              </button>
            </div>

            <label className={styles.settingRow}>
              <span className={styles.settingName}><MessagesSquare size={13} /> Style</span>
              <select className={styles.inlineSelect} value={responseStyle} onChange={(e) => setResponseStyle(e.target.value)}>
                {STYLE_CHOICES.map((s) => (
                  <option key={s.id} value={s.id}>{s.label}</option>
                ))}
              </select>
            </label>

            <label className={styles.settingRow}>
              <span className={styles.settingName}><Volume2 size={13} /> Assistant</span>
              <select className={styles.inlineSelect} value={voiceId} onChange={(e) => setVoiceId(e.target.value)}>
                {VOICE_CHOICES.map((v) => (
                  <option key={v.id} value={v.id}>{v.label}</option>
                ))}
              </select>
            </label>
          </section>
        </aside>
      </div>

      {/* Last reply ticker */}
      {lastReply && (
        <footer className={styles.replyTicker}>
          <span className={styles.replyLabel}>J.A.R.V.I.S.</span>
          <span className={styles.replyText}>{lastReply.slice(-420)}</span>
          {isSpeaking && (
            <button type="button" className={styles.textBtn} onClick={onStopSpeaking}>
              <VolumeX size={12} /> Stop
            </button>
          )}
        </footer>
      )}
    </div>
  );
}
