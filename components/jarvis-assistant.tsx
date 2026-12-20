"use client";
import { useLocalPreference } from "@/components/use-local-preference";
import { defaultAssistantPreferences, normalizeAssistantPreferences } from "@/lib/assistant-preferences";
import { controlFetch } from "@/lib/control-fetch";
import { FullAccessButton } from "@/components/control-session";
import { DeepWorkAccess } from "@/components/deep-work-access";
import { JarvisTaskCard, type JarvisTaskSummary } from "@/components/jarvis-task-card";
import { JarvisMessageCards, renderSafeMarkdown, type JarvisPersona } from "@/components/jarvis-tool-cards";
import { JarvisVoiceStage, type RecentCommand, type VoiceStageMode } from "@/components/jarvis-voice-stage";

import React, { useEffect, useRef, useState, useId } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  Cpu,
  ExternalLink,
  FileText,
  Layers,
  ListTodo,
  Loader2,
  Mic,
  MicOff,
  Play,
  Plus,
  RotateCcw,
  Search,
  Send,
  Sliders,
  Sparkles,
  Square,
  Trash2,
  Trash,
  Volume2,
  VolumeX,
  X,
  BookOpen,
  Monitor,
  Camera,
  Clock,
  Calendar,
  History,
  RefreshCw,
  Users,
  AudioLines,
  GraduationCap,
  Zap,
} from "lucide-react";
import type { ControlCenterTab, PublicSettings } from "@/lib/types";
import type { DeviceApprovalProposal, JarvisChatMessage, JarvisEvent, ProposedAction, TaughtTaskRun, ToolResult } from "@/lib/jarvis-types";
import type { AgenticJob, ResearchDossier, TaughtTask } from "@/lib/agentic-store";
import type { AutonomousMission } from "@/lib/computer-use-types";
import styles from "./jarvis-assistant.module.css";

// The chat console runs the SAME six backend engines as the Voice Stage —
// selecting here changes the pipeline for chat sends (and the Voice Stage too,
// both share the persisted mode).
const CHAT_ENGINES: Array<{
  id: VoiceStageMode;
  label: string;
  engine: string;
  title: string;
  icon: React.ComponentType<{ size?: number | string; strokeWidth?: number | string }>;
}> = [
  { id: "general", label: "General", engine: "Journal Engine", title: "Everyday tasks & control — recalls what it knows about you", icon: Bot },
  { id: "deep_work", label: "Deep Work", engine: "Deep Work Engine", title: "Frame → research → draft → refine → save to Documents/Jarvis", icon: BookOpen },
  { id: "creative", label: "Creative", engine: "Creative Studio", title: "Ideate → draft → polish, with optional file delivery", icon: Sparkles },
  { id: "system_control", label: "System Control", engine: "Actuation Engine", title: "Deterministic one-command actuation of PC and phone", icon: Cpu },
  { id: "learning", label: "Learning", engine: "Skill Engine", title: "Tutoring + teach tasks and replay them by trigger phrase", icon: GraduationCap },
  { id: "quick_actions", label: "Quick Actions", engine: "Fast Path Engine", title: "Instant deterministic commands — one action, one sentence", icon: Zap },
];

interface JarvisAssistantProps {
  settings: PublicSettings;
  goTo: (tab: ControlCenterTab) => void;
  addReminder?: (title: string, note: string, url?: string) => void;
}

const EXAMPLE_PROMPTS = [
  "Play song arj kiya hai in YouTube right now",
  "Check git repository status and inspect latest commits",
  "Take a desktop screenshot and verify active windows",
  "Research recent papers on autonomous multi-agent systems",
];

let jarvisMessageSeq = 0;
function nextJarvisMessageId(suffix: string): string {
  jarvisMessageSeq += 1;
  return `msg_${jarvisMessageSeq}_${suffix}`;
}

type JarvisStreamHandlers = {
  onDelta: (fullText: string) => void;
  onToolStart: (label: string) => void;
  onToolResult: (tool: string, result: ToolResult) => void;
  onConfirmation: (action: ProposedAction) => void;
  onDeviceApproval: (approval: DeviceApprovalProposal) => void;
  onAnalysis?: (analysis: { domain: string; intent: string; plan: string[] }) => void;
  onError: (message: string) => void;
  onDone: (fullText: string) => void;
};

// Reads the J.A.R.V.I.S. event stream to completion and returns the full
// assistant text. Module-level on purpose: it owns all mutable accumulation.
async function consumeJarvisStream(
  body: ReadableStream<Uint8Array>,
  handlers: JarvisStreamHandlers,
): Promise<string> {
  const reader = body.getReader();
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
        const event: JarvisEvent = JSON.parse(jsonStr);

        if (event.type === "text_delta") {
          accumulated += event.text;
          handlers.onDelta(accumulated);
        } else if (event.type === "tool_start") {
          handlers.onToolStart(event.label);
        } else if (event.type === "tool_result") {
          handlers.onToolResult(event.tool, event.result);
        } else if (event.type === "confirmation_required") {
          handlers.onConfirmation(event.action);
        } else if (event.type === "device_approval_required") {
          handlers.onDeviceApproval(event.approval);
        } else if (event.type === "analysis") {
          handlers.onAnalysis?.({ domain: event.domain, intent: event.intent, plan: event.plan });
        } else if (event.type === "error") {
          handlers.onError(event.message);
        } else if (event.type === "done") {
          handlers.onDone(accumulated);
        }
      } catch (e) {
        console.error("Error parsing event line", e);
      }
    }
  }

  return accumulated;
}

type SpeechRecognitionLike = {
  start: () => void;
  stop: () => void;
  abort: () => void;
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionResultEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
};

type SpeechRecognitionResultEvent = {
  resultIndex: number;
  results: { length: number } & Record<number, { isFinal: boolean; 0: { transcript: string } }>;
};

type SpeechRecognitionWindow = {
  SpeechRecognition?: new () => SpeechRecognitionLike;
  webkitSpeechRecognition?: new () => SpeechRecognitionLike;
};

type DrawerTab = "tasks" | "routines" | "jobs" | "screen" | "crew";
type DrawerState = "none" | DrawerTab;

const PERSONA_LABELS: Record<JarvisPersona, string> = {
  executive: "Executive",
  research: "Deep Research",
  operator: "Operator",
  tactical: "Tactical",
};

// Crew capability chips — what each user-created agent is allowed to do.
const CREW_CAPABILITY_LABELS: Record<string, string> = {
  all: "Everything",
  device: "Device control",
  code: "Code & shell",
  media: "Media & volume",
  tasks: "Tasks & reminders",
  research: "Research & web",
  knowledge: "Knowledge OS",
  browser: "Isolated browser",
  subagents: "Sub-agents",
};

type CrewAgentSummary = {
  id: string;
  name: string;
  persona: string;
  capabilities: string[];
  accent: string;
  enabled: boolean;
};

export function JarvisAssistant({ settings, goTo, addReminder }: JarvisAssistantProps) {
  const id = useId();
  const [preferences, setPreferences] = useLocalPreference("jarvis-preferences-v1", defaultAssistantPreferences, normalizeAssistantPreferences);
  const [persona, setPersona] = useState<JarvisPersona>("executive");
  const [messages, setMessages] = useState<JarvisChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [activeToolActivity, setActiveToolActivity] = useState<string | null>(null);
  const [pendingConfirmation, setPendingConfirmation] = useState<ProposedAction | null>(null);
  const [pendingDeviceApproval, setPendingDeviceApproval] = useState<DeviceApprovalProposal | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Side drawer: the chat is the main surface; routines, jobs, live tasks and
  // the screen mirror live one tap away without stealing chat width.
  const [drawer, setDrawer] = useState<DrawerState>("none");
  const [showPrefs, setShowPrefs] = useState(false);

  // Neural Voice State
  const [neuralVoiceEnabled, setNeuralVoiceEnabled] = useState<boolean>(true);
  const [neuralVoicePersona, setNeuralVoicePersona] = useState<string>("en-US-ChristopherNeural");
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);

  // Live Screen Mirror State (lives inside the drawer's Screen tab)
  const [screenImage, setScreenImage] = useState<string | null>(null);
  const [isCapturingScreen, setIsCapturingScreen] = useState(false);
  const [screenAutoRefresh, setScreenAutoRefresh] = useState(false);
  const [screenClickMode, setScreenClickMode] = useState<"left" | "double" | "right">("left");
  const [screenFeedback, setScreenFeedback] = useState<string | null>(null);
  const screenRef = useRef<HTMLImageElement | null>(null);

  // Background Agentic Jobs State
  const [backgroundJobs, setBackgroundJobs] = useState<AgenticJob[]>([]);
  const [selectedDossier, setSelectedDossier] = useState<ResearchDossier | null>(null);
  const [newJobQuery, setNewJobQuery] = useState("");
  const [isStartingJob, setIsStartingJob] = useState(false);

  // Background Jarvis Tasks (multi-tasker fleet)
  const [tasks, setTasks] = useState<JarvisTaskSummary[]>([]);
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);

  // Taught Tasks State (Workflow Teacher)
  const [taughtTasks, setTaughtTasks] = useState<TaughtTask[]>([]);
  const [showTeachModal, setShowTeachModal] = useState(false);
  const [newTeachName, setNewTeachName] = useState("");
  const [newTeachTrigger, setNewTeachTrigger] = useState("");
  const [newTeachDesc, setNewTeachDesc] = useState("");
  const [newTeachSteps, setNewTeachSteps] = useState<string[]>([""]);
  const [isSavingTeachTask, setIsSavingTeachTask] = useState(false);
  const [runningTaskId, setRunningTaskId] = useState<string | null>(null);

  // Scheduled Routines & Run History State
  const [taskRuns, setTaskRuns] = useState<TaughtTaskRun[]>([]);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [showScheduleModal, setShowScheduleModal] = useState(false);
  const [schedulingTask, setSchedulingTask] = useState<TaughtTask | null>(null);
  const [isSavingSchedule, setIsSavingSchedule] = useState(false);

  // Wall-clock tick for countdown badges (kept out of render for purity)
  const [nowMs, setNowMs] = useState<number | null>(null);

  // Crew — user-created specialist agents (top-left console)
  const [crewAgents, setCrewAgents] = useState<CrewAgentSummary[]>([]);
  const [activeCrewId, setActiveCrewId] = useState<string>("");
  const [crewLoading, setCrewLoading] = useState(false);
  const [crewNameDraft, setCrewNameDraft] = useState("");
  const [crewPersonaDraft, setCrewPersonaDraft] = useState("");
  const [crewCapsDraft, setCrewCapsDraft] = useState<string[]>(["all"]);
  const [crewBusy, setCrewBusy] = useState(false);

  // Full-screen Voice Stage — the dedicated voice section
  const [voiceStageOpen, setVoiceStageOpen] = useState(false);

  // Voice State — voice is an input modality of the same chat, not a
  // separate screen, so chat and voice always share identical features.
  const [isListening, setIsListening] = useState(false);
  const [isRequestingMic, setIsRequestingMic] = useState(false);
  const [voiceTranscript, setVoiceTranscript] = useState("");
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [voiceOutputEnabled, setVoiceOutputEnabled] = useState(true);
  const [speakReplies, setSpeakReplies] = useState(false);
  const [speechRate, setSpeechRate] = useState<1.0 | 1.25>(1.0);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [selectedVoiceUri, setSelectedVoiceUri] = useState<string>("");
  const [continuousVoice, setContinuousVoice] = useState(false);
  const continuousVoiceRef = useRef(false);
  const autoSendRef = useRef<(text: string) => void>(() => {});
  const crewLoadRef = useRef<() => void>(() => {});
  const [speechSupported] = useState<boolean>(() =>
    typeof window !== "undefined" &&
    Boolean((window as SpeechRecognitionWindow).SpeechRecognition || (window as unknown as SpeechRecognitionWindow).webkitSpeechRecognition),
  );
  // Mobile browsers block autoplaying audio that was not triggered by a
  // gesture; when a reply is ready but playback was refused, surface a
  // one-tap play button instead of failing silently.
  const [blockedAudio, setBlockedAudio] = useState<{ url: string; text: string } | null>(null);

  // Voice Stage: capability mode + voice settings, persisted locally.
  const VOICE_MODE_IDS: VoiceStageMode[] = ["general", "deep_work", "creative", "system_control", "learning", "quick_actions"];
  const [voiceMode, setVoiceMode] = useLocalPreference<VoiceStageMode>(
    "jarvis-voice-mode-v1",
    "general",
    (v) => (typeof v === "string" && VOICE_MODE_IDS.includes(v as VoiceStageMode) ? (v as VoiceStageMode) : "general"),
  );
  const [wakeWordEnabled, setWakeWordEnabled] = useLocalPreference("jarvis-wake-enabled-v1", true, (v) => v === true);
  const [wakeWord, setWakeWord] = useLocalPreference("jarvis-wake-word-v1", "Jarvis", (v) => (typeof v === "string" && v.trim() ? v.slice(0, 20) : "Jarvis"));
  const [noiseCancellation, setNoiseCancellation] = useLocalPreference("jarvis-noise-cancel-v1", true, (v) => v === true);
  const [responseStyle, setResponseStyle] = useLocalPreference(
    "jarvis-response-style-v1",
    "professional",
    (v) => (typeof v === "string" && ["professional", "concise", "witty"].includes(v) ? v : "professional"),
  );
  const [voiceVolume, setVoiceVolume] = useLocalPreference("jarvis-voice-volume-v1", 100, (v) => (typeof v === "number" && v >= 0 && v <= 100 ? Math.round(v) : 100));
  const [deviceTarget, setDeviceTarget] = useState<"computer" | "mobile">("computer");

  // Deterministic analyze→plan telemetry streamed from the brain.
  const [analysisIntent, setAnalysisIntent] = useState<string | null>(null);
  const [planSteps, setPlanSteps] = useState<string[]>([]);

  // Recent voice commands for one-tap replay.
  const [recentCommands, setRecentCommands] = useState<RecentCommand[]>([]);

  const pushRecentCommand = (text: string) => {
    const clean = text.trim();
    if (!clean) return;
    setRecentCommands((prev) => {
      const next = [{ text: clean, at: Date.now() }, ...prev.filter((c) => c.text.toLowerCase() !== clean.toLowerCase())].slice(0, 8);
      try { localStorage.setItem("jarvis-recent-commands-v1", JSON.stringify(next)); } catch {}
      return next;
    });
  };

  useEffect(() => {
    try {
      const saved = localStorage.getItem("jarvis-recent-commands-v1");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) setRecentCommands(parsed.filter((c) => c && typeof c.text === "string").slice(0, 8));
      }
    } catch { /* Storage unavailable — recents stay in memory. */ }
  }, []);

  const messagesStreamRef = useRef<HTMLDivElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const voiceRequestRef = useRef<AbortController | null>(null);
  const pulseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const voiceActive = isListening || isRequestingMic || Boolean(voiceTranscript);
  const activeTasksCount = tasks.filter((t) => t.status === "running" || t.status === "queued").length;

  const scrollToBottom = () => {
    // Scroll the stream container itself — scrollIntoView would move the whole
    // page and shove the composer out of view after every send.
    const stream = messagesStreamRef.current;
    if (stream) stream.scrollTop = stream.scrollHeight;
  };

  useEffect(() => {
    // Never auto-scroll the empty welcome state — it is taller than the
    // stream on small screens and scrolling would clip its heading.
    if (messages.length === 0) return;
    scrollToBottom();
  }, [messages, activeToolActivity, pendingConfirmation]);

  // While Jarvis streams, keep the newest tokens in view — token updates
  // mutate the last message in place and can miss the array-change effect.
  useEffect(() => {
    if (!isStreaming) return;
    scrollToBottom();
    const pin = window.setInterval(scrollToBottom, 350);
    return () => window.clearInterval(pin);
  }, [isStreaming]);

  // Typing or focusing the composer always reveals the latest turn instead of
  // leaving the operator scrolled into history.
  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const revealLatest = () => scrollToBottom();
    textarea.addEventListener("focus", revealLatest);
    return () => textarea.removeEventListener("focus", revealLatest);
  }, []);

  // Reactive 3D Audio & Processing Pulse Canvas Animation
  useEffect(() => {
    const canvas = pulseCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let animId: number;
    let frame = 0;

    const render = () => {
      frame += 0.05;
      const w = canvas.width;
      const h = canvas.height;
      const cx = w / 2;
      const cy = h / 2;

      ctx.clearRect(0, 0, w, h);

      // Status color
      const baseColor = isStreaming
        ? "245, 158, 11"
        : isListening
        ? "239, 68, 68"
        : isSpeaking
        ? "16, 185, 129"
        : "56, 189, 248";

      // Concentric pulsing rings
      for (let i = 1; i <= 3; i++) {
        const radius = ((frame * 5 + i * 6) % 15) + 3;
        const alpha = Math.max(0, 1 - radius / 18);
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(${baseColor}, ${alpha.toFixed(2)})`;
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }

      // Core energetic orb
      ctx.beginPath();
      ctx.arc(cx, cy, 3.5, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${baseColor}, 0.95)`;
      ctx.shadowColor = `rgba(${baseColor}, 0.8)`;
      ctx.shadowBlur = 8;
      ctx.fill();
      ctx.shadowBlur = 0;

      animId = requestAnimationFrame(render);
    };

    render();
    return () => cancelAnimationFrame(animId);
  }, [isStreaming, isListening, isSpeaking]);

  // Load Background Jobs
  const fetchJobs = async () => {
    try {
      const res = await fetch("/api/jarvis/jobs?limit=10");
      if (res.ok) {
        const data = await res.json();
        if (data.jobs) setBackgroundJobs(data.jobs);
      }
    } catch (err) {
      console.error("Failed to load background jobs", err);
    }
  };

  // Load Jarvis background tasks (multi-tasker fleet)
  const fetchTasks = async () => {
    try {
      const res = await fetch("/api/jarvis/tasks?limit=30");
      if (res.ok) {
        const data = await res.json();
        if (data.tasks) setTasks(data.tasks as JarvisTaskSummary[]);
      }
    } catch (err) {
      console.error("Failed to load Jarvis tasks", err);
    }
  };

  // Load Taught Tasks
  const fetchTaughtTasks = async () => {
    try {
      const res = await fetch("/api/jarvis/taught-tasks?limit=25");
      if (res.ok) {
        const data = await res.json();
        if (data.tasks) setTaughtTasks(data.tasks);
      }
    } catch (err) {
      console.error("Failed to load taught tasks", err);
    }
  };

  // Load Task Runs History
  const fetchTaskRuns = async () => {
    try {
      const res = await fetch("/api/jarvis/taught-tasks/runs?limit=30");
      if (res.ok) {
        const data = await res.json();
        if (data.runs) setTaskRuns(data.runs);
      }
    } catch (err) {
      console.error("Failed to load task runs", err);
    }
  };

  // Computer Use Agent Status
  const [activeComputerMission, setActiveComputerMission] = useState<AutonomousMission | null>(null);
  const [computerSkillsCount, setComputerSkillsCount] = useState<number>(0);

  const fetchComputerStatus = async () => {
    try {
      const res = await fetch("/api/computer-use");
      if (res.ok) {
        const data = await res.json();
        setActiveComputerMission(data.activeMission || null);
        setComputerSkillsCount(data.totalSkills || 0);
      }
    } catch {}
  };

  const handleScheduleTask = async (
    scheduleType: "manual" | "one_time" | "recurring",
    inMins?: number,
    intervalMins?: number,
  ) => {
    if (!schedulingTask) return;
    setIsSavingSchedule(true);
    try {
      const res = await fetch(`/api/jarvis/taught-tasks/${schedulingTask.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          scheduleType,
          inMinutes: inMins,
          intervalMinutes: intervalMins,
        }),
      });
      if (res.ok) {
        setShowScheduleModal(false);
        setSchedulingTask(null);
        fetchTaughtTasks();
      }
    } catch (err) {
      console.error("Failed to schedule task", err);
    } finally {
      setIsSavingSchedule(false);
    }
  };

  useEffect(() => {
    const kickoff = setTimeout(() => {
      fetchJobs();
      fetchTasks();
      fetchTaughtTasks();
      fetchTaskRuns();
      fetchComputerStatus();
    }, 0);
    const interval = setInterval(() => {
      setNowMs(Date.now());
      fetchJobs();
      fetchTasks();
      fetchTaughtTasks();
      fetchComputerStatus();
    }, 5000);
    return () => {
      clearTimeout(kickoff);
      clearInterval(interval);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const deleteTask = async (taskId: string) => {
    try {
      const res = await fetch(`/api/jarvis/taught-tasks/${taskId}`, { method: "DELETE" });
      if (res.ok) fetchTaughtTasks();
    } catch (err) {
      console.error("Failed to delete taught task", err);
    }
  };

  const saveTeachTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTeachName.trim() || !newTeachTrigger.trim()) return;
    const validSteps = newTeachSteps.map((s) => s.trim()).filter(Boolean);
    if (validSteps.length === 0) return;

    setIsSavingTeachTask(true);
    try {
      const res = await fetch("/api/jarvis/taught-tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newTeachName.trim(),
          triggerPhrase: newTeachTrigger.trim(),
          description: newTeachDesc.trim() || undefined,
          steps: validSteps.map((instruction, idx) => ({
            id: `step_${idx + 1}`,
            instruction,
          })),
        }),
      });
      if (res.ok) {
        setShowTeachModal(false);
        setNewTeachName("");
        setNewTeachTrigger("");
        setNewTeachDesc("");
        setNewTeachSteps([""]);
        fetchTaughtTasks();
      }
    } catch (err) {
      console.error("Failed to save taught task", err);
    } finally {
      setIsSavingTeachTask(false);
    }
  };

  // Load available speech synthesis voices
  useEffect(() => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      const updateVoices = () => {
        const available = window.speechSynthesis.getVoices();
        setVoices(available);
        const british = available.find(
          (v) => v.lang === "en-GB" || v.name.includes("UK") || v.name.includes("British"),
        );
        const fallback = available.find((v) => v.lang.startsWith("en"));
        if (british) {
          setSelectedVoiceUri(british.voiceURI);
        } else if (fallback) {
          setSelectedVoiceUri(fallback.voiceURI);
        }
      };

      updateVoices();
      window.speechSynthesis.onvoiceschanged = updateVoices;
    }
  }, []);

  // Initialize Speech Recognition
  useEffect(() => {
    if (typeof window === "undefined") return;

    const speechWindow = window as SpeechRecognitionWindow;
    const RecognitionCtor = speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;

    if (!RecognitionCtor) {
      return;
    }

    const recognition: SpeechRecognitionLike = new RecognitionCtor();
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.lang = preferences.language;

    recognition.onstart = () => {
      setIsListening(true);
      setIsRequestingMic(false);
      setErrorMessage(null);
      // Barge-in: opening the microphone always interrupts current speech.
      try {
        if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
      } catch {}
      voiceRequestRef.current?.abort();
      setIsSpeaking(false);
    };

    recognition.onresult = (event: SpeechRecognitionResultEvent) => {
      let interim = "";
      let final = "";

      for (let i = 0; i < event.results.length; i++) {
        const transcript = event.results[i][0].transcript;
        if (event.results[i].isFinal) {
          final += transcript;
        } else {
          interim += transcript;
        }
      }

      setVoiceTranscript(interim);
      if (final.trim()) {
        const said = final.trim().slice(0, 2500);
        if (continuousVoiceRef.current) {
          // Hands-free loop: with the wake word enabled, only phrases addressed
          // to Jarvis are executed; everything else stays on the transcript
          // line and is ignored.
          if (wakeWordEnabledRef.current && wakeWordRef.current.trim()) {
            const pattern = wakeWordPattern(wakeWordRef.current.trim());
            if (!pattern.test(said)) {
              setVoiceTranscript(said);
              return;
            }
            const command = said.replace(pattern, "").trim();
            setVoiceTranscript("");
            if (command) {
              setInput(command);
              autoSendRef.current(command);
            }
            return;
          }
          setVoiceTranscript("");
          autoSendRef.current(said);
          return;
        }
        setInput(said);
      }
    };

    recognition.onerror = (event: { error: string }) => {
      if (event.error === "no-speech") return;
      if (event.error === "not-allowed" || event.error === "permission-denied") {
        setErrorMessage("Microphone permission was denied. Allow mic access in the browser, or type instead.");
      } else {
        setErrorMessage(`Voice recognition error: ${event.error}`);
      }
      setIsListening(false);
      setIsRequestingMic(false);
    };

    recognition.onend = () => {
      setIsListening(false);
      setIsRequestingMic(false);
      setVoiceTranscript("");
      // Hands-free loop: keep listening until the user leaves voice mode or
      // turns the mode off. Ignore while a response is streaming.
      if (continuousVoiceRef.current) {
        window.setTimeout(() => {
          if (continuousVoiceRef.current) {
            try { recognition.start(); } catch {}
          }
        }, 400);
      }
    };

    recognitionRef.current = recognition;

    return () => {
      try {
        recognition.abort();
      } catch {}
    };
  }, [preferences.language]);

  useEffect(() => {
    continuousVoiceRef.current = continuousVoice;
  }, [continuousVoice]);

  // Wake-word refs — the recognition effect below only re-creates on language
  // change, so the live gate must read through refs.
  const wakeWordEnabledRef = useRef(wakeWordEnabled);
  const wakeWordRef = useRef(wakeWord);
  useEffect(() => { wakeWordEnabledRef.current = wakeWordEnabled; }, [wakeWordEnabled]);
  useEffect(() => { wakeWordRef.current = wakeWord; }, [wakeWord]);

  const wakeWordPattern = (word: string) =>
    new RegExp(`^${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[\\s,.!:;]*`, "i");

  // Cleanup audio on unmount
  useEffect(() => {
    return () => {
      if (audioPlayerRef.current) {
        try {
          audioPlayerRef.current.pause();
        } catch {}
      }
    };
  }, []);

  const fallbackBrowserSpeak = (cleanText: string) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      setIsSpeaking(false);
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(cleanText);
    utterance.rate = responseStyle === "concise" ? 1.25 : speechRate;
    utterance.pitch = responseStyle === "witty" ? 1.1 : 1.0;
    utterance.volume = Math.max(0, Math.min(1, voiceVolume / 100));
    if (selectedVoiceUri) {
      const v = voices.find((item) => item.voiceURI === selectedVoiceUri);
      if (v) utterance.voice = v;
    }
    utterance.onstart = () => setIsSpeaking(true);
    utterance.onend = () => setIsSpeaking(false);
    utterance.onerror = () => setIsSpeaking(false);
    window.speechSynthesis.speak(utterance);
  };

  const speakResponse = async (text: string) => {
    if (!voiceOutputEnabled || typeof window === "undefined") return;
    stopSpeaking();

    const cleanText = text
      .replace(/```[\s\S]*?```/g, "")
      .replace(/[*_#`[\]()]/g, "")
      .trim();

    if (!cleanText) return;

    // Voice brevity: long reports (Deep Work essays, dossiers) live on screen
    // and in saved files — the voice channel speaks the opening, never the
    // whole artifact.
    let spokenText = cleanText;
    if (cleanText.length > 700) {
      const cut = cleanText.slice(0, 700);
      const lastStop = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
      spokenText = `${lastStop > 200 ? cut.slice(0, lastStop + 1) : cut.replace(/\s+\S*$/, "")} Full text is on your screen, Sir.`;
    }

    if (neuralVoiceEnabled && neuralVoicePersona !== "browser") {
      try {
        setIsSpeaking(true);
        const voiceController = new AbortController();
        voiceRequestRef.current = voiceController;
        const styleRate = responseStyle === "concise" || speechRate === 1.25 ? "+25%" : "+0%";
        const stylePitch = responseStyle === "witty" ? "+12Hz" : "+0Hz";
        const res = await fetch("/api/jarvis/voice", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: voiceController.signal,
          body: JSON.stringify({
            text: spokenText,
            voice: neuralVoicePersona,
            rate: styleRate,
            pitch: stylePitch,
          }),
        });

        if (!res.ok) throw new Error(`Neural TTS status ${res.status}`);
        const blob = await res.blob();
        if (voiceController.signal.aborted) return;
        const audioUrl = URL.createObjectURL(blob);
        const audio = new Audio(audioUrl);
        audio.volume = Math.max(0, Math.min(1, voiceVolume / 100));
        audio.setAttribute("playsinline", "true");
        audio.setAttribute("webkit-playsinline", "true");
        audio.preload = "auto";
        audioPlayerRef.current = audio;

        audio.onended = () => {
          setIsSpeaking(false);
          URL.revokeObjectURL(audioUrl);
          setBlockedAudio((current) => (current?.url === audioUrl ? null : current));
        };
        audio.onerror = () => {
          setIsSpeaking(false);
          URL.revokeObjectURL(audioUrl);
          setBlockedAudio(null);
          fallbackBrowserSpeak(spokenText);
        };

        try {
          await audio.play();
          return;
        } catch {
          // Mobile autoplay policy: playback needs a user gesture. Park the
          // clip behind a one-tap play button instead of failing silently.
          setIsSpeaking(false);
          setBlockedAudio({ url: audioUrl, text: spokenText });
          return;
        }
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") return;
        console.warn("Neural voice failed, falling back to local speech synthesis:", err);
        fallbackBrowserSpeak(cleanText);
        return;
      }
    }

    fallbackBrowserSpeak(cleanText);
  };

  const playBlockedAudio = async () => {
    if (!blockedAudio) return;
    const { url } = blockedAudio;
    const audio = new Audio(url);
    audio.setAttribute("playsinline", "true");
    audioPlayerRef.current = audio;
    setBlockedAudio(null);
    setIsSpeaking(true);
    audio.onended = () => {
      setIsSpeaking(false);
      URL.revokeObjectURL(url);
    };
    audio.onerror = () => {
      setIsSpeaking(false);
      URL.revokeObjectURL(url);
    };
    try {
      await audio.play();
    } catch {
      setIsSpeaking(false);
    }
  };

  const stopSpeaking = () => {
    voiceRequestRef.current?.abort();
    voiceRequestRef.current = null;
    if (audioPlayerRef.current) {
      try {
        audioPlayerRef.current.pause();
        audioPlayerRef.current.currentTime = 0;
      } catch {}
      audioPlayerRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setBlockedAudio(null);
    setIsSpeaking(false);
  };

  // Screen mirror helpers (drawer Screen tab)
  const captureScreen = async () => {
    setIsCapturingScreen(true);
    try {
      const res = await controlFetch("/api/system", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "screenshot" }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.screenshot?.url) {
          setScreenImage(data.screenshot.url);
          setScreenFeedback(null);
        } else {
          setScreenFeedback("Capture succeeded but no frame was returned.");
        }
      } else {
        const data = await res.json().catch(() => null);
        setScreenFeedback(
          res.status === 403 || res.status === 401
            ? "Screen capture was blocked by the host bridge — check whether emergency lockdown is engaged."
            : data?.error || `Screen capture failed (HTTP ${res.status}).`,
        );
      }
    } catch (err) {
      console.error("Screen capture error:", err);
      setScreenFeedback("Screen capture failed — the host is unreachable.");
    } finally {
      setIsCapturingScreen(false);
    }
  };

  const handleScreenClick = async (e: React.MouseEvent<HTMLImageElement>) => {
    if (!screenRef.current) return;
    const rect = screenRef.current.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const y = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
    const xNorm = Math.round((x / rect.width) * 1000);
    const yNorm = Math.round((y / rect.height) * 1000);

    let takeoverAction = "click";
    if (screenClickMode === "double") takeoverAction = "double_click";
    else if (screenClickMode === "right") takeoverAction = "right_click";

    setScreenFeedback(`${takeoverAction} at (${Math.round(xNorm / 10)}%, ${Math.round(yNorm / 10)}%)…`);

    try {
      const res = await controlFetch("/api/system", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: screenClickMode === "double" ? "double_click" : "click_mouse",
          button: screenClickMode === "right" ? "right" : "left",
          x: xNorm,
          y: yNorm,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setScreenFeedback(
          data?.requiresApproval
            ? "This input needs approval — send the request from a mission or approve it on a paired device."
            : data?.error || `Input failed (HTTP ${res.status}).`,
        );
        return;
      }
      setScreenFeedback(`${takeoverAction} at (${Math.round(xNorm / 10)}%, ${Math.round(yNorm / 10)}%) — done`);
      setTimeout(() => {
        void captureScreen();
      }, 400);
    } catch (err) {
      console.error("Failed to actuate click", err);
      setScreenFeedback("Input failed — the host is unreachable.");
    }
  };

  const sendRemoteKey = async (keyCombination: string) => {
    setScreenFeedback(`Hotkey: ${keyCombination}…`);
    try {
      const res = await controlFetch("/api/system", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "takeover_input",
          takeover_action: "keypress",
          key: keyCombination,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setScreenFeedback(
          data?.requiresApproval
            ? "This input needs approval — send the request from a mission or approve it on a paired device."
            : data?.error || `Hotkey failed (HTTP ${res.status}).`,
        );
        return;
      }
      setScreenFeedback(`Hotkey: ${keyCombination} — done`);
      setTimeout(() => {
        void captureScreen();
      }, 400);
    } catch (err) {
      console.error("Failed to send key", err);
      setScreenFeedback("Hotkey failed — the host is unreachable.");
    }
  };

  // Capture as soon as the Screen tab opens; auto-refresh while enabled.
  useEffect(() => {
    if (drawer === "screen") {
      const timer = setTimeout(() => void captureScreen(), 0);
      return () => clearTimeout(timer);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawer]);

  useEffect(() => {
    if (drawer === "screen" && screenAutoRefresh) {
      const timer = setInterval(() => {
        void captureScreen();
      }, 2500);
      return () => clearInterval(timer);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawer, screenAutoRefresh]);

  const handleSend = async (
    messageText?: string,
    confirmationOption?: { actionId: string; confirmed: boolean },
    sendOpts?: { fromVoice?: boolean },
  ) => {
    if (isStreaming && !confirmationOption) return;
    const textToSend = (messageText !== undefined ? messageText : input).trim();
    if (!textToSend && !confirmationOption) return;

    // Fast slash commands
    if (textToSend.toLowerCase() === "/computer-use" || textToSend.toLowerCase() === "/computer") {
      setInput("");
      goTo("computer-use");
      return;
    }
    if (textToSend.toLowerCase().startsWith("/teach skill") || textToSend.toLowerCase() === "/teach") {
      setInput("");
      goTo("computer-use");
      return;
    }

    stopSpeaking();
    setErrorMessage(null);
    setAnalysisIntent(null);
    setPlanSteps([]);
    if (!confirmationOption) pushRecentCommand(textToSend);

    const userMessage: JarvisChatMessage = {
      id: nextJarvisMessageId("u"),
      role: "user",
      content: confirmationOption
        ? confirmationOption.confirmed ? "Confirm action" : "Cancel action"
        : textToSend,
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };

    const nextMessages = [...messages, userMessage];
    setMessages(nextMessages);
    if (!messageText && !confirmationOption) {
      setInput("");
      textareaRef.current?.focus();
    }
    setIsStreaming(true);

    const assistantMessageId = nextJarvisMessageId("a");
    const initialAssistantMessage: JarvisChatMessage = {
      id: assistantMessageId,
      role: "assistant",
      content: "",
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };

    setMessages((prev) => [...prev, initialAssistantMessage]);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const clientTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

      const res = await controlFetch("/api/jarvis/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          messages: [...(preferences.context.trim() ? [{ role: "user" as const, content: "Working context I supplied: " + preferences.context }] : []), ...nextMessages.slice(-12)].map((m) => ({
            role: m.role,
            content: m.content,
            toolCallId: "toolCallId" in m ? m.toolCallId : undefined,
          })),
          mode: sendOpts?.fromVoice ? "voice" : "chat",
          voiceMode,
          agentId: activeCrewId || undefined,
          confirmation: confirmationOption,
          clientTimeZone,
        }),
      });

      if (!res.ok || !res.body) {
        throw new Error(`Server returned status ${res.status}`);
      }

      await consumeJarvisStream(res.body, {
        onDelta: (fullText) => {
          setMessages((prev) =>
            prev.map((msg) =>
              msg.id === assistantMessageId ? { ...msg, content: fullText } : msg,
            ),
          );
        },
        onToolStart: (label) => setActiveToolActivity(label),
        onToolResult: (tool, result) => {
          setActiveToolActivity(null);
          setMessages((prev) =>
            prev.map((msg) =>
              msg.id === assistantMessageId
                ? { ...msg, toolName: tool, toolResult: result }
                : msg,
            ),
          );
          // Refresh side panels for tools that mutate their data.
          if (tool === "start_background_job" || tool === "research_papers") {
            fetchJobs();
          }
          if (tool === "teach_task" || tool === "run_taught_task") {
            fetchTaughtTasks();
          }
          if (tool === "open_url" || tool === "play_media") {
            const data = result.data as { url?: string; openedOnDevice?: boolean; duplicate?: boolean } | undefined;
            // The host already opened the tab server-side (openedOnDevice) —
            // window.open here would duplicate it. Only fall back to a client
            // popup when the device open failed or ran on a different machine.
            if (data?.url && data.openedOnDevice !== true) {
              try {
                window.open(data.url, "_blank", "noopener,noreferrer");
              } catch {}
            }
          }
        },
        onConfirmation: (action) => setPendingConfirmation(action),
        onDeviceApproval: (approval) => setPendingDeviceApproval(approval),
        onAnalysis: (analysis) => {
          setAnalysisIntent(analysis.intent);
          setPlanSteps(analysis.plan);
        },
        onError: (message) => setErrorMessage(message),
        onDone: (fullText) => {
          setIsStreaming(false);
          setActiveToolActivity(null);
          if ((sendOpts?.fromVoice || speakReplies) && fullText) {
            void speakResponse(fullText);
          }
        },
      });
    } catch (err) {
      if (!(err instanceof Error && err.name === "AbortError")) {
        setErrorMessage(err instanceof Error ? err.message : "Failed to communicate with J.A.R.V.I.S.");
      }
    } finally {
      setIsStreaming(false);
      setActiveToolActivity(null);
      abortControllerRef.current = null;
    }
  };

  // One-time receipt flow: approve the digest, then replay the exact {tool,
  // args} to the non-streaming broker. The server consumes the receipt, so a
  // replayed or edited body can never execute twice.
  const approveDeviceAction = async (approval: DeviceApprovalProposal) => {
    setPendingDeviceApproval(null);
    setErrorMessage(null);
    const stamp = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const appendResult = (content: string) =>
      setMessages((prev) => [...prev, { id: nextJarvisMessageId("a"), role: "assistant", content, timestamp: stamp }]);
    try {
      const approved = await controlFetch("/api/control/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "approve", digest: approval.digest, confirmed: true }),
      });
      if (!approved.ok) {
        const payload = await approved.json().catch(() => null);
        appendResult(`Approval did not go through: ${payload?.error || `status ${approved.status}`}. Ask me to try the action again.`);
        return;
      }
      const replay = await controlFetch(approval.endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tool: approval.tool, args: approval.args }),
      });
      const payload = await replay.json().catch(() => null);
      appendResult(
        replay.ok
          ? `Approved and executed: ${approval.title}.`
          : `Approved, but execution failed: ${payload?.error || `status ${replay.status}`}.`,
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Device approval failed.");
    }
  };

  useEffect(() => {
    autoSendRef.current = (text: string) => { void handleSend(text, undefined, { fromVoice: true }); };
  });

  // Crew roster refresh — on mount and whenever the Crew console opens.
  useEffect(() => {
    const loadCrew = async () => {
      setCrewLoading(true);
      try {
        const res = await controlFetch("/api/jarvis/agents");
        if (res.ok) {
          const data = await res.json();
          setCrewAgents(Array.isArray(data.agents) ? data.agents : []);
        }
      } catch {
        // Crew is optional chrome; the chat works without it.
      } finally {
        setCrewLoading(false);
      }
    };
    void loadCrew();
    crewLoadRef.current = loadCrew;
  }, []);

  // --- Crew console helpers ---
  const refreshCrew = () => crewLoadRef.current?.();

  const createCrewAgent = async () => {
    if (!crewNameDraft.trim() || !crewPersonaDraft.trim() || crewBusy) return;
    setCrewBusy(true);
    try {
      const res = await controlFetch("/api/jarvis/agents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: crewNameDraft, persona: crewPersonaDraft, capabilities: crewCapsDraft }),
      });
      if (res.ok) {
        setCrewNameDraft("");
        setCrewPersonaDraft("");
        setCrewCapsDraft(["all"]);
        refreshCrew();
      } else {
        const data = await res.json().catch(() => null);
        setErrorMessage(data?.error || "Agent creation failed.");
      }
    } catch {
      setErrorMessage("Agent creation failed.");
    } finally {
      setCrewBusy(false);
    }
  };

  const deleteCrewAgentById = async (agentId: string) => {
    try {
      await controlFetch(`/api/jarvis/agents/${agentId}`, { method: "DELETE" });
      setActiveCrewId((current) => (current === agentId ? "" : current));
      refreshCrew();
    } catch {
      // Roster refresh will surface the state.
    }
  };

  // --- Full-screen Voice Stage ---
  const openVoiceStage = () => {
    setVoiceStageOpen(true);
    setContinuousVoice(true);
    if (!isListening && !isRequestingMic) togglePushToTalk();
  };

  const closeVoiceStage = () => {
    if (isListening || isRequestingMic) togglePushToTalk();
    stopSpeaking();
    setContinuousVoice(false);
    setVoiceStageOpen(false);
  };

  const runTask = (task: TaughtTask) => {
    setRunningTaskId(task.id);
    handleSend(`Run taught task: ${task.name}`);
    setTimeout(() => setRunningTaskId(null), 1500);
  };

  const handleStopGeneration = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      setIsStreaming(false);
      setActiveToolActivity(null);
    }
  };

  const togglePushToTalk = () => {
    if (!speechSupported) {
      setErrorMessage("Speech recognition is unavailable in this browser (it is missing on iOS Safari). Type below, or use voice on Android Chrome / desktop Chrome or Edge.");
      return;
    }
    if (!recognitionRef.current) {
      setErrorMessage("Microphone is not ready yet. Try again in a moment.");
      return;
    }

    if (isListening || isRequestingMic) {
      recognitionRef.current?.abort();
      setIsListening(false);
      setIsRequestingMic(false);
      setVoiceTranscript("");
    } else {
      if (isStreaming) handleStopGeneration();
      stopSpeaking();
      setVoiceTranscript("");
      try {
        setIsRequestingMic(true);
        recognitionRef.current?.start();
      } catch (err) {
        setIsRequestingMic(false);
        setErrorMessage("Microphone could not start. Check browser permissions and try again.");
        console.error("Speech recognition start error", err);
      }
    }
  };

  const triggerNewBackgroundJob = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newJobQuery.trim() || isStartingJob) return;

    setIsStartingJob(true);
    try {
      const res = await fetch("/api/jarvis/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: newJobQuery.trim(), type: "paper_research" }),
      });
      if (res.ok) {
        setNewJobQuery("");
        fetchJobs();
      }
    } catch (err) {
      console.error("Failed to start job", err);
    } finally {
      setIsStartingJob(false);
    }
  };

  // Multi-tasker: spawn the composer text as an independent background task.
  // The live task card renders inline in the chat stream.
  const spawnBackgroundTask = async (text?: string) => {
    const message = (text ?? input).trim();
    if (!message) return;
    setErrorMessage(null);
    setInput("");

    const stamp = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const userMessage: JarvisChatMessage = {
      id: nextJarvisMessageId("u"),
      role: "user",
      content: message,
      timestamp: stamp,
    };
    const taskId = nextJarvisMessageId("t");
    setMessages((prev) => [
      ...prev,
      userMessage,
      {
        id: taskId,
        role: "assistant",
        content: "Task spawned to the background fleet — tracking it live below. You can keep chatting in the meantime.",
        toolName: "background_task",
        timestamp: stamp,
      },
    ]);

    try {
      const clientTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
      const res = await controlFetch("/api/jarvis/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, mode: "chat", clientTimeZone }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.task) {
        throw new Error(data?.error || `Task spawn failed (HTTP ${res.status}).`);
      }
      const spawned = data.task as JarvisTaskSummary;
      setMessages((prev) =>
        prev.map((msg) =>
          msg.id === taskId
            ? { ...msg, toolResult: { ok: true, data: { task: spawned }, meta: { source: "task_engine", timestamp: spawned.createdAt } } as ToolResult }
            : msg,
        ),
      );
      fetchTasks();
    } catch (err) {
      setMessages((prev) =>
        prev.map((msg) =>
          msg.id === taskId
            ? { ...msg, content: `Task spawn failed: ${err instanceof Error ? err.message : "unknown error"}.`, toolName: undefined, toolResult: undefined }
            : msg,
        ),
      );
    }
  };

  const clearConversation = () => {
    stopSpeaking();
    setMessages([]);
    setPendingConfirmation(null);
    setPendingDeviceApproval(null);
    setErrorMessage(null);
  };

  const activeProvider = settings.ai.provider !== "none" ? settings.ai.provider : "Offline";
  const activeModel = settings.ai.model || "Default";

  // Live provider status instead of a static settings label. The probe is the
  // same model-discovery endpoint Settings uses, so what the chip reports is
  // what chat will actually reach.
  const [providerStatus, setProviderStatus] = useState<{ state: "checking" | "ready" | "degraded" | "offline" | "rate_limited"; detail: string }>({ state: "checking", detail: "Checking provider…" });
  const probeProvider = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    let cancelled = false;
    const probe = async () => {
      const provider = settings.ai.provider;
      if (!provider || provider === "none") {
        if (!cancelled) setProviderStatus({ state: "offline", detail: "No AI provider configured. Add one in Settings → AI providers." });
        return;
      }
      try {
        const res = await fetch("/api/ai/models", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ provider, useSavedKey: true }),
        });
        const payload = await res.json().catch(() => null) as { models?: unknown[]; error?: string } | null;
        if (cancelled) return;
        if (res.status === 429) setProviderStatus({ state: "rate_limited", detail: payload?.error || "Provider rate limit hit. Retries continue every 5 minutes." });
        else if (res.ok && Array.isArray(payload?.models) && payload.models.length > 0) setProviderStatus({ state: "ready", detail: `${payload.models.length} models available.` });
        else if (res.ok) setProviderStatus({ state: "degraded", detail: "Provider reachable but returned no usable models." });
        else setProviderStatus({ state: "offline", detail: payload?.error || `Provider check failed (HTTP ${res.status}).` });
      } catch (err) {
        if (!cancelled) setProviderStatus({ state: "offline", detail: err instanceof Error ? err.message : "Could not reach the provider." });
      }
    };
    probeProvider.current = probe;
    const timer = window.setTimeout(() => void probe(), 0);
    const poll = window.setInterval(() => void probe(), 300_000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.clearInterval(poll);
    };
  }, [settings.ai.provider]);
  const providerDot: Record<typeof providerStatus.state, string> = {
    checking: "#38bdf8",
    ready: "#34d399",
    degraded: "#f59e0b",
    offline: "#ef4444",
    rate_limited: "#f59e0b",
  };

  const lastAssistantReply = [...messages].reverse().find((m) => m.role === "assistant")?.content || "";
  const statusText = isStreaming
    ? "Processing"
    : isListening
    ? "Listening"
    : isSpeaking
    ? "Speaking"
    : activeTasksCount > 0
    ? `${activeTasksCount} task${activeTasksCount > 1 ? "s" : ""} running`
    : "Active";

  const drawerOpen = drawer !== "none";

  return (
    <div className={styles.chatApp}>
      {/* Top bar — the whole Jarvis surface in one slim row */}
      <header className={styles.chatTopBar}>
        <canvas
          ref={pulseCanvasRef}
          width={34}
          height={34}
          className={styles.chatOrb}
          title="J.A.R.V.I.S. Core Neural Pulse"
        />
        <div className={styles.chatIdentity}>
          <h2>
            J.A.R.V.I.S.
            <span className={styles.statusTag} data-state={isStreaming ? "busy" : "idle"}>{statusText}</span>
          </h2>
          <span className={styles.chatSub} title={providerStatus.detail}>
            <span className={styles.providerDot} style={{ background: providerDot[providerStatus.state] }} />
            {activeProvider} · {PERSONA_LABELS[persona]}
          </span>
        </div>

        <select
          className={styles.personaSelect}
          value={persona}
          onChange={(e) => setPersona(e.target.value as JarvisPersona)}
          aria-label="Operational persona"
          title="Executive: briefings and synthesis · Research: literature mining · Operator: desktop autonomy · Tactical: rapid commands"
        >
          <option value="executive">Executive</option>
          <option value="research">Deep Research</option>
          <option value="operator">Operator</option>
          <option value="tactical">Tactical</option>
        </select>

        <div className={styles.topBarActions}>
          <DeepWorkAccess className={styles.topBarBtn} />
          <button
            type="button"
            className={`${styles.topBarBtn} ${drawer === "crew" ? styles.topBarBtnActive : ""}`}
            onClick={() => setDrawer(drawer === "crew" ? "none" : "crew")}
            title="Agent Crew — create your own specialist agents that answer in chat"
          >
            <Users size={15} />
            <span>Crew</span>
            {activeCrewId && <span className={styles.topBarBadge} title="Custom agent active">●</span>}
          </button>
          <button
            type="button"
            className={`${styles.topBarBtn} ${voiceStageOpen ? styles.topBarBtnActive : ""}`}
            onClick={() => (voiceStageOpen ? closeVoiceStage() : openVoiceStage())}
            title="Voice Stage — full-screen voice control of the whole PC and mobile"
          >
            <AudioLines size={15} />
            <span>Voice</span>
          </button>
          <button
            type="button"
            className={`${styles.topBarBtn} ${drawer === "tasks" ? styles.topBarBtnActive : ""}`}
            onClick={() => setDrawer(drawer === "tasks" ? "none" : "tasks")}
            title="Background task fleet — spawn and control parallel tasks"
          >
            <ListTodo size={15} />
            <span>Tasks</span>
            {activeTasksCount > 0 && <span className={styles.topBarBadge}>{activeTasksCount}</span>}
          </button>
          <button
            type="button"
            className={`${styles.topBarBtn} ${drawer === "routines" || drawer === "jobs" || drawer === "screen" ? styles.topBarBtnActive : ""}`}
            onClick={() => setDrawer(drawerOpen && drawer !== "tasks" ? "none" : "routines")}
            title="Routines, research jobs and the live screen mirror"
          >
            <Sliders size={15} />
            <span>Console</span>
          </button>
          <button
            type="button"
            className={styles.topBarBtn}
            onClick={() => setShowPrefs((v) => !v)}
            title="Conversation preferences and working context"
          >
            <Cpu size={15} />
          </button>
          <button
            type="button"
            className={styles.topBarBtn}
            onClick={clearConversation}
            disabled={messages.length === 0}
            title="Clear conversation"
          >
            <Trash2 size={15} />
          </button>
        </div>
      </header>

      {showPrefs && (
        <div className={styles.prefsPopover}>
          <label>
            Voice language
            <select value={preferences.language} onChange={(e) => setPreferences({ ...preferences, language: e.target.value })}>
              <option value="en-US">English (US)</option>
              <option value="en-GB">English (UK)</option>
              <option value="ur-PK">Urdu (Pakistan)</option>
            </select>
          </label>
          <label className={styles.prefsContext}>
            Working context (included with your next messages)
            <textarea
              rows={3}
              maxLength={1500}
              value={preferences.context}
              onChange={(e) => setPreferences({ ...preferences, context: e.target.value })}
              placeholder="Current objective, constraints, and preferred response format"
            />
          </label>
          <p>Voice uses your browser’s speech service and may send audio to its provider. Transcripts stay in an editable draft until you press Send. Device actions run with owner consent; irreversible operations are announced before they execute.</p>
        </div>
      )}

      {errorMessage && (
        <div className="error-banner" style={{ margin: "8px 2px 0" }}>
          <AlertTriangle size={14} />
          <span>{errorMessage}</span>
          <button type="button" className={styles.errorDismiss} onClick={() => setErrorMessage(null)} aria-label="Dismiss error">
            <X size={13} />
          </button>
        </div>
      )}

      <div className={styles.chatBody}>
        {/* Chat column — the main, full-size surface */}
        <section className={styles.chatColumn}>
          <div ref={messagesStreamRef} className={styles.messagesStream} role="log" aria-live="polite">
            {messages.length === 0 ? (
              <div className={styles.emptyState}>
                <div className={styles.emptyOrb}>
                  <Sparkles size={26} />
                </div>
                <h3>At your service, Sir.</h3>
                <p>
                  Full control of this PC from one chat — apps, shell, Python automation, desktop input, research,
                  routines. Send several instructions as background tasks; I run them in parallel and report back.
                </p>
                <div className={styles.examplePrompts}>
                  {EXAMPLE_PROMPTS.map((prompt, idx) => (
                    <button
                      key={idx}
                      className={styles.promptCard}
                      onClick={() => {
                        setInput(prompt);
                        handleSend(prompt);
                      }}
                    >
                      <span>{prompt}</span>
                      <ArrowRight size={13} />
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg) => (
                <div key={msg.id} className={`${styles.messageRow} ${styles[msg.role]}`}>
                  <div className={`${styles.avatar} ${styles[msg.role]}`}>
                    {msg.role === "user" ? "You" : <Bot size={15} />}
                  </div>
                  <div className={styles.messageStack}>
                    {msg.role === "assistant" && (msg.toolName || (msg.content && msg.content.length > 180)) && (
                      <div className={styles.traceChip}>
                        <Sparkles size={11} />
                        <span>Autonomous Strategy &amp; Execution Trace</span>
                      </div>
                    )}
                    <div className={styles.bubble}>
                      {msg.content ? (
                        renderSafeMarkdown(msg.content)
                      ) : (
                        <Loader2 size={15} className={styles.spin} />
                      )}
                    </div>

                    {msg.toolName === "background_task" && (msg.toolResult as { data?: { task?: JarvisTaskSummary } } | undefined)?.data?.task ? (
                      <JarvisTaskCard
                        taskId={String(((msg.toolResult as { data?: { task?: JarvisTaskSummary } }).data!.task!).id)}
                        initial={(msg.toolResult as { data: { task: JarvisTaskSummary } }).data.task}
                      />
                    ) : (
                      <JarvisMessageCards
                        msg={msg}
                        persona={persona}
                        goTo={goTo}
                        addReminder={addReminder}
                        onSpeak={(text) => void speakResponse(text)}
                        onRefreshJobs={fetchJobs}
                        onRefreshTasks={fetchTaughtTasks}
                      />
                    )}
                  </div>
                </div>
              ))
            )}

            {/* Active Tool Chip */}
            {activeToolActivity && (
              <div className={styles.toolChip}>
                <Loader2 size={13} className={styles.spin} />
                <span>{activeToolActivity}</span>
              </div>
            )}

            {/* Confirmation Card */}
            {pendingConfirmation && (
              <div className={styles.confirmationCard}>
                <div className={styles.confirmationTitle}>
                  <AlertTriangle size={15} /> Confirmation Required
                </div>
                <div className={styles.confirmationSummary}>
                  {pendingConfirmation.summary}
                </div>
                <div className={styles.confirmationActions}>
                  <button
                    className={styles.confirmBtn}
                    onClick={() => {
                      const action = pendingConfirmation;
                      setPendingConfirmation(null);
                      handleSend(undefined, { actionId: action.actionId, confirmed: true });
                    }}
                  >
                    Confirm
                  </button>
                  <button
                    className={styles.cancelBtn}
                    onClick={() => {
                      const action = pendingConfirmation;
                      setPendingConfirmation(null);
                      handleSend(undefined, { actionId: action.actionId, confirmed: false });
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {/* Device Approval Card — sensitive action awaiting one-time receipt */}
            {pendingDeviceApproval && (
              <div className={styles.confirmationCard}>
                <div className={styles.confirmationTitle}>
                  <AlertTriangle size={15} /> Device approval required
                </div>
                <div className={styles.confirmationSummary}>
                  <strong>{pendingDeviceApproval.title}</strong>
                  <br />
                  {pendingDeviceApproval.detail}
                </div>
                <div className={styles.confirmationActions}>
                  <button
                    className={styles.confirmBtn}
                    onClick={() => {
                      const approval = pendingDeviceApproval;
                      setPendingDeviceApproval(null);
                      void approveDeviceAction(approval);
                    }}
                  >
                    Approve once
                  </button>
                  <button
                    className={styles.cancelBtn}
                    onClick={() => setPendingDeviceApproval(null)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Blocked-audio recovery pill (mobile autoplay policy) */}
          {blockedAudio && (
            <button type="button" className={styles.blockedAudioPill} onClick={() => void playBlockedAudio()}>
              <Play size={13} /> Tap to play the voice reply
            </button>
          )}

          {/* Voice strip — same chat, voice as an input modality */}
          {(voiceActive || isSpeaking || continuousVoice) && (
            <div className={styles.voiceStrip}>
              <button
                type="button"
                className={`${styles.voiceOrb} ${isListening ? styles.voiceOrbListening : ""} ${isSpeaking ? styles.voiceOrbSpeaking : ""}`}
                onClick={togglePushToTalk}
                aria-label={isListening || isRequestingMic ? "Stop microphone" : "Start microphone"}
                title={isListening || isRequestingMic ? "Stop microphone" : "Start microphone"}
              >
                {isListening || isRequestingMic ? <MicOff size={16} /> : <Mic size={16} />}
              </button>
              <div className={styles.voiceStripMain}>
                <div className={styles.voiceStripState}>
                  {isListening
                    ? "Listening… (speak to barge in)"
                    : isRequestingMic
                    ? "Requesting microphone…"
                    : isStreaming
                    ? "Thinking…"
                    : isSpeaking
                    ? "Speaking… (tap the mic to interrupt)"
                    : continuousVoice
                    ? "Hands-free idle — say something"
                    : "Microphone ready"}
                </div>
                {voiceTranscript ? (
                  <div className={styles.voiceStripTranscript}>“{voiceTranscript}”</div>
                ) : null}
              </div>
              <div className={styles.voiceStripActions}>
                <button
                  type="button"
                  className={`${styles.voiceStripBtn} ${continuousVoice ? styles.voiceStripBtnActive : ""}`}
                  onClick={() => setContinuousVoice((v) => !v)}
                  aria-pressed={continuousVoice}
                  title="Keep listening after every reply"
                >
                  Hands-free
                </button>
                <button
                  type="button"
                  className={styles.voiceStripBtn}
                  onClick={() => setSpeechRate((rate) => (rate === 1.0 ? 1.25 : 1.0))}
                  title="Speech rate"
                >
                  {speechRate}x
                </button>
                {isSpeaking && (
                  <button type="button" className={styles.voiceStripBtn} onClick={stopSpeaking}>
                    <VolumeX size={12} /> Stop
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Composer */}
          <div className={styles.composer}>
            {/* Engine selector — same six engines as the Voice Stage; the active
                engine's backend pipeline handles every chat send. */}
            <div className={styles.engineStrip} role="tablist" aria-label="Assistant engine mode">
              {CHAT_ENGINES.map((m) => {
                const Icon = m.icon;
                const activeEngine = voiceMode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    role="tab"
                    aria-selected={activeEngine}
                    title={`${m.engine} — ${m.title}`}
                    className={`${styles.engineChip} ${activeEngine ? styles.engineChipActive : ""}`}
                    onClick={() => setVoiceMode(m.id)}
                  >
                    <Icon size={12} />
                    <span>{m.label}</span>
                  </button>
                );
              })}
              <span className={styles.engineStripActive}>
                {(CHAT_ENGINES.find((m) => m.id === voiceMode) || CHAT_ENGINES[0]).engine}
              </span>
            </div>

            <div className={styles.quickChipRow}>
              <button
                type="button"
                className={styles.quickChip}
                onClick={() => handleSend("Research recent breakthroughs in autonomous multi-agent systems")}
              >
                Research briefing
              </button>
              <button
                type="button"
                className={styles.quickChip}
                onClick={() => handleSend("Take a desktop screenshot and verify active windows")}
              >
                Capture screen
              </button>
              <button
                type="button"
                className={styles.quickChip}
                onClick={() => handleSend("Report my current system status: CPU, memory, disk and battery health.")}
              >
                System status
              </button>
              <button
                type="button"
                className={styles.quickChip}
                onClick={() => handleSend("Summarize my daily brief and today's top priorities.")}
              >
                Daily brief
              </button>
            </div>

            <form
              className={styles.composerForm}
              onSubmit={(e) => {
                e.preventDefault();
                handleSend();
              }}
            >
              <button
                type="button"
                className={`${styles.composerSideBtn} ${voiceActive ? styles.composerSideBtnActive : ""}`}
                onClick={togglePushToTalk}
                title={speechSupported ? "Voice input (hands-free supported)" : "Voice input unavailable in this browser"}
                aria-label="Voice input"
              >
                {voiceActive ? <MicOff size={16} /> : <Mic size={16} />}
              </button>

              <textarea
                ref={textareaRef}
                className={styles.textarea}
                placeholder="Ask J.A.R.V.I.S. — or use the layers button to run it as a parallel background task…"
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    handleSend();
                  }
                }}
                maxLength={2500}
              />

              <button
                type="button"
                className={styles.composerSideBtn}
                onClick={() => spawnBackgroundTask()}
                disabled={!input.trim()}
                title="Spawn as a background task — Jarvis keeps chatting while it runs"
                aria-label="Spawn as background task"
              >
                <Layers size={16} />
              </button>

              {isStreaming ? (
                <button
                  type="button"
                  className={styles.sendButton}
                  style={{ background: "var(--danger)" }}
                  onClick={handleStopGeneration}
                  title="Stop generating"
                >
                  <Square size={15} />
                </button>
              ) : (
                <button
                  type="submit"
                  className={styles.sendButton}
                  disabled={!input.trim()}
                  title="Send message (Enter)"
                >
                  <Send size={15} />
                </button>
              )}
            </form>

            <div className={styles.composerMeta}>
              <FullAccessButton />
              <button
                type="button"
                className={`${styles.speakRepliesToggle} ${speakReplies ? styles.speakRepliesOn : ""}`}
                onClick={() => {
                  if (speakReplies && isSpeaking) stopSpeaking();
                  setSpeakReplies((v) => !v);
                }}
                title="Speak every reply with the neural voice"
              >
                {speakReplies ? <Volume2 size={12} /> : <VolumeX size={12} />}
                {speakReplies ? "Voice on" : "Voice off"}
              </button>
              <select
                className={styles.voiceMiniSelect}
                value={neuralVoicePersona}
                onChange={(e) => setNeuralVoicePersona(e.target.value)}
                aria-label="Select neural voice"
                title="Neural voice for spoken replies"
              >
                <option value="en-US-ChristopherNeural">Christopher</option>
                <option value="en-GB-RyanNeural">Ryan (UK)</option>
                <option value="en-US-GuyNeural">Guy</option>
                <option value="en-US-JennyNeural">Jenny</option>
                <option value="ur-PK-AsadNeural">Urdu (Asad)</option>
                <option value="browser">Browser voice</option>
              </select>
              <span className={styles.composerMetaRight}>
                <span>Model: <strong>{activeModel}</strong></span>
                <span>{input.length}/2500</span>
              </span>
            </div>
          </div>
        </section>

        {/* Drawer scrim (mobile only) */}
        {drawerOpen && <div className={styles.drawerScrim} onClick={() => setDrawer("none")} aria-hidden="true" />}

        {/* Side drawer — tasks fleet, routines, research jobs, live screen */}
        <aside className={styles.sideDrawer} data-open={drawerOpen}>
          <div className={styles.drawerHeader}>
            <div className={styles.drawerTabs} role="tablist" aria-label="Assistant console">
              {(["crew", "tasks", "routines", "jobs", "screen"] as DrawerTab[]).map((tab) => (
                <button
                  key={tab}
                  role="tab"
                  aria-selected={drawer === tab}
                  className={`${styles.drawerTab} ${drawer === tab ? styles.drawerTabActive : ""}`}
                  onClick={() => setDrawer(tab)}
                >
                  {tab === "crew" ? "Crew" : tab === "tasks" ? "Tasks" : tab === "routines" ? "Routines" : tab === "jobs" ? "Jobs" : "Screen"}
                  {tab === "tasks" && activeTasksCount > 0 ? (
                    <span className={styles.drawerTabBadge}>{activeTasksCount}</span>
                  ) : null}
                </button>
              ))}
            </div>
            <button type="button" className={styles.drawerClose} onClick={() => setDrawer("none")} aria-label="Close panel">
              <X size={14} />
            </button>
          </div>

          <div className={styles.drawerBody}>
            {drawer === "crew" && (
              <div className={styles.drawerSection}>
                <div className={styles.drawerSectionTitle}>Agent Crew</div>
                <p className={styles.drawerHint}>
                  Forge specialist agents and pick who answers. A persona shapes every reply; capability chips gate which tools it may touch. Chat, Voice Stage and background tasks all follow the selected agent.
                </p>

                <button
                  type="button"
                  className={`${styles.crewCard} ${activeCrewId === "" ? styles.crewCardActive : ""}`}
                  onClick={() => setActiveCrewId("")}
                >
                  <span className={styles.crewDot} style={{ background: "var(--coral, #38bdf8)" }} />
                  <span className={styles.crewMain}>
                    <strong>J.A.R.V.I.S. Core {activeCrewId === "" ? "· live" : ""}</strong>
                    <small>Full executive AI — every tool unlocked</small>
                  </span>
                </button>

                {crewAgents.map((agent) => (
                  <div key={agent.id} className={`${styles.crewCard} ${activeCrewId === agent.id ? styles.crewCardActive : ""}`}>
                    <button type="button" className={styles.crewSelect} onClick={() => setActiveCrewId(agent.id)}>
                      <span className={styles.crewDot} style={{ background: agent.accent }} />
                      <span className={styles.crewMain}>
                        <strong>{agent.name}{activeCrewId === agent.id ? " · live" : ""}</strong>
                        <small>{agent.persona.slice(0, 110)}{agent.persona.length > 110 ? "…" : ""}</small>
                        <span className={styles.crewChips}>
                          {agent.capabilities.map((cap) => (
                            <em key={cap}>{CREW_CAPABILITY_LABELS[cap] || cap}</em>
                          ))}
                        </span>
                      </span>
                    </button>
                    <button type="button" className={styles.crewDelete} onClick={() => void deleteCrewAgentById(agent.id)} aria-label={`Delete ${agent.name}`}>
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
                {!crewLoading && crewAgents.length === 0 && (
                  <p className={styles.drawerHint}>No custom agents yet — forge your first specialist below.</p>
                )}

                <div className={styles.crewForm}>
                  <div className={styles.drawerSectionTitle}>Forge a new agent</div>
                  <input
                    className={styles.crewInput}
                    value={crewNameDraft}
                    onChange={(e) => setCrewNameDraft(e.target.value.slice(0, 60))}
                    placeholder="Agent name — e.g. Shadow Operator"
                    maxLength={60}
                  />
                  <textarea
                    className={styles.crewPersona}
                    value={crewPersonaDraft}
                    onChange={(e) => setCrewPersonaDraft(e.target.value.slice(0, 4000))}
                    placeholder={"Persona & orders — how it thinks, speaks, what it prioritizes.\ne.g. 'You are a cybersecurity sentinel. Speak tersely. Audit before acting.'"}
                    rows={4}
                    maxLength={4000}
                  />
                  <div className={styles.crewChips}>
                    {Object.entries(CREW_CAPABILITY_LABELS).map(([cap, label]) => (
                      <button
                        key={cap}
                        type="button"
                        className={`${styles.crewChip} ${crewCapsDraft.includes(cap) ? styles.crewChipActive : ""}`}
                        onClick={() =>
                          setCrewCapsDraft((current) => {
                            if (cap === "all") return ["all"];
                            const withoutAll = current.filter((c) => c !== "all");
                            return withoutAll.includes(cap)
                              ? withoutAll.filter((c) => c !== cap)
                              : [...withoutAll, cap];
                          })
                        }
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    className={styles.crewCreate}
                    onClick={() => void createCrewAgent()}
                    disabled={crewBusy || !crewNameDraft.trim() || !crewPersonaDraft.trim()}
                  >
                    {crewBusy ? <Loader2 size={14} className={styles.spin} /> : <Plus size={14} />} Create agent
                  </button>
                </div>
              </div>
            )}
            {drawer === "tasks" && (
              <div className={styles.drawerSection}>
                <p className={styles.drawerHint}>
                  Parallel background tasks — each runs the full agentic stack (tools, desktop control, research) on its own.
                  Device actions are serialized automatically so parallel tasks never fight over the PC.
                </p>
                {tasks.length === 0 ? (
                  <p className={styles.drawerEmpty}>
                    No background tasks yet. Type an instruction and press the <Layers size={11} /> button in the composer to run it as a task.
                  </p>
                ) : (
                  tasks.map((task) => (
                    <div key={task.id} className={styles.drawerTaskItem}>
                      <button
                        type="button"
                        className={styles.drawerTaskRow}
                        onClick={() => setExpandedTaskId(expandedTaskId === task.id ? null : task.id)}
                      >
                        <span className={styles.drawerTaskTitle}>{task.title}</span>
                        <span className={styles.drawerTaskStatus} data-status={task.status}>
                          {task.status === "running" ? <Loader2 size={10} className={styles.spin} /> : null}
                          {task.status} · {task.stepCount} steps
                        </span>
                      </button>
                      {expandedTaskId === task.id && (
                        <JarvisTaskCard taskId={task.id} initial={task} defaultOpen onCancel={() => fetchTasks()} />
                      )}
                    </div>
                  ))
                )}
              </div>
            )}

            {drawer === "routines" && (
              <div className={styles.drawerSection}>
                <div className={styles.drawerSectionHead}>
                  <h3><BookOpen size={14} /> Taught Tasks &amp; Workflows</h3>
                  <div className={styles.drawerSectionActions}>
                    <button
                      type="button"
                      className={styles.drawerMiniBtn}
                      onClick={() => {
                        fetchTaskRuns();
                        setShowHistoryModal(true);
                      }}
                    >
                      <History size={11} /> History
                    </button>
                    <button type="button" className={styles.drawerMiniBtn} onClick={() => setShowTeachModal(true)}>
                      <Plus size={11} /> Teach
                    </button>
                  </div>
                </div>
                {taughtTasks.length === 0 ? (
                  <p className={styles.drawerEmpty}>
                    No custom routines taught yet. Teach via chat (“teach task …”) or the button above.
                  </p>
                ) : (
                  taughtTasks.map((task) => (
                    <div key={task.id} className={styles.taughtTaskItem}>
                      <div className={styles.taughtTaskTop}>
                        <span className={styles.taughtTaskName}>{task.name}</span>
                        <span className={styles.triggerBadge}>“{task.triggerPhrase}”</span>
                      </div>
                      {task.description && <div className={styles.taughtTaskDesc}>{task.description}</div>}
                      <div className={styles.taughtTaskActions}>
                        <div className={styles.taughtTaskMeta}>
                          <span>
                            {task.steps.length} {task.steps.length === 1 ? "step" : "steps"} · Run {task.runCount}x
                          </span>
                          {task.scheduleType === "one_time" && task.scheduledTime ? (
                            <span className={`${styles.scheduleBadge} ${styles.scheduled}`} title={`Scheduled at ${task.scheduledTime}`}>
                              <Clock size={10} /> In {nowMs === null ? "…" : Math.max(0, Math.round((new Date(task.scheduledTime).getTime() - nowMs) / 60000))}m
                            </span>
                          ) : task.scheduleType === "recurring" ? (
                            <span className={`${styles.scheduleBadge} ${styles.recurring}`} title={`Every ${task.intervalMinutes}m`}>
                              <RotateCcw size={10} /> Every {task.intervalMinutes}m
                            </span>
                          ) : (
                            <span className={styles.scheduleBadge}>Manual</span>
                          )}
                        </div>
                        <div className={styles.taughtTaskButtons}>
                          <button
                            type="button"
                            className={styles.scheduleBtn}
                            onClick={() => {
                              setSchedulingTask(task);
                              setShowScheduleModal(true);
                            }}
                            title="Schedule this routine"
                          >
                            <Calendar size={11} />
                          </button>
                          <button
                            type="button"
                            className={styles.runTaskBtn}
                            disabled={runningTaskId === task.id}
                            onClick={() => runTask(task)}
                          >
                            {runningTaskId === task.id ? <Loader2 size={11} className={styles.spin} /> : <Play size={11} />}
                            Run
                          </button>
                          <button
                            type="button"
                            className={styles.deleteTaskBtn}
                            onClick={() => deleteTask(task.id)}
                            title="Delete taught task"
                          >
                            <Trash size={12} />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))
                )}
                {activeComputerMission && (activeComputerMission.status === "running" || activeComputerMission.status === "paused" || activeComputerMission.status === "queued") ? (
                  <div className={styles.missionMini}>
                    <div className={styles.missionMiniHead}>
                      <span>Mission {activeComputerMission.status}</span>
                      <button type="button" className={styles.drawerMiniBtn} onClick={() => goTo("computer-use")}>
                        <Monitor size={11} /> Open Computer Use
                      </button>
                    </div>
                    <div className={styles.missionMiniGoal}>{activeComputerMission.goal}</div>
                    <div className={styles.missionMiniMeta}>
                      Step {activeComputerMission.currentSubtaskIndex + 1} of {activeComputerMission.totalSubtasks}
                      {computerSkillsCount ? ` · ${computerSkillsCount} skills taught` : ""}
                    </div>
                  </div>
                ) : null}
              </div>
            )}

            {drawer === "jobs" && (
              <div className={styles.drawerSection}>
                <div className={styles.drawerSectionHead}>
                  <h3><Sparkles size={14} /> Launch Background Research</h3>
                </div>
                <p className={styles.drawerHint}>
                  Queues an autonomous literature review and paper search that runs while you are away.
                </p>
                <form onSubmit={triggerNewBackgroundJob} className={styles.jobForm}>
                  <input
                    type="text"
                    className="input"
                    placeholder="Topic: e.g. solid-state batteries, LLM agents"
                    value={newJobQuery}
                    onChange={(e) => setNewJobQuery(e.target.value)}
                  />
                  <button
                    type="submit"
                    className="button"
                    disabled={!newJobQuery.trim() || isStartingJob}
                  >
                    {isStartingJob ? <Loader2 size={13} className={styles.spin} /> : "Launch"}
                  </button>
                </form>

                <div className={styles.drawerSectionHead} style={{ marginTop: 14 }}>
                  <h3><FileText size={14} /> Agentic Dossiers</h3>
                  <span className={styles.drawerCount}>{backgroundJobs.length} records</span>
                </div>
                {backgroundJobs.length === 0 ? (
                  <p className={styles.drawerEmpty}>
                    No background jobs recorded yet. Ask J.A.R.V.I.S. by text/voice or use the launch box above.
                  </p>
                ) : (
                  backgroundJobs.slice(0, 8).map((job) => (
                    <div key={job.id} className={styles.jobItem}>
                      <div className={styles.jobItemTop}>
                        <span className={styles.jobQuery}>{job.query}</span>
                        <span className={`${styles.statusBadge} ${styles[job.status]}`}>
                          {job.status}
                        </span>
                      </div>
                      <div className={styles.jobProgress}>
                        {job.progress || (job.status === "completed" ? "Synthesis complete." : "Processing…")}
                      </div>
                      {job.dossier && (
                        <button
                          type="button"
                          className={styles.viewDossierBtn}
                          onClick={() => setSelectedDossier(job.dossier!)}
                        >
                          <Search size={12} /> Read Dossier ({job.dossier.papers?.length || 0} papers)
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}

            {drawer === "screen" && (
              <div className={styles.drawerSection}>
                <div className={styles.drawerSectionHead}>
                  <h3><Monitor size={14} /> Live Screen Mirror</h3>
                  <span className={styles.drawerCount}>{screenFeedback || "Remote view & input"}</span>
                </div>
                <div className={styles.screenControlsBar}>
                  <button
                    type="button"
                    className="button"
                    onClick={captureScreen}
                    disabled={isCapturingScreen}
                  >
                    <Camera size={13} style={{ marginRight: 4 }} />
                    {isCapturingScreen ? "Capturing..." : "Capture"}
                  </button>
                  <button
                    type="button"
                    className={`button ${screenAutoRefresh ? "primary" : "secondary"}`}
                    onClick={() => setScreenAutoRefresh((v) => !v)}
                  >
                    <RefreshCw size={13} style={{ marginRight: 4, animation: screenAutoRefresh ? "spin 2s linear infinite" : "none" }} />
                    Auto (2.5s): {screenAutoRefresh ? "ON" : "OFF"}
                  </button>
                  <div className={styles.clickModeSwitch}>
                    <span>Click:</span>
                    {(["left", "double", "right"] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        className={`${styles.clickModeBtn} ${screenClickMode === m ? styles.clickModeBtnActive : ""}`}
                        onClick={() => setScreenClickMode(m)}
                      >
                        {m === "left" ? "Left" : m === "double" ? "Double" : "Right"}
                      </button>
                    ))}
                  </div>
                </div>

                <div className={styles.screenCanvasWrap}>
                  {screenImage ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      ref={screenRef}
                      src={screenImage}
                      alt="Live Desktop Mirror"
                      className={styles.screenImage}
                      onClick={handleScreenClick}
                      title="Click anywhere to actuate on PC"
                    />
                  ) : (
                    <div className={styles.screenEmptyState}>
                      <Monitor size={32} style={{ color: "var(--muted)", marginBottom: 8 }} />
                      <p style={{ margin: 0, fontSize: "13px" }}>No desktop frame loaded yet.</p>
                      <button
                        type="button"
                        className="button primary"
                        style={{ marginTop: 12, fontSize: "12px" }}
                        onClick={captureScreen}
                      >
                        Capture Live Screen
                      </button>
                    </div>
                  )}
                </div>

                <div className={styles.hotkeyBar}>
                  <span className={styles.hotkeyLabel}>Hotkeys:</span>
                  {[
                    ["win", "⊞ Win"],
                    ["alt+tab", "Alt+Tab"],
                    ["win+d", "Win+D"],
                    ["win+r", "Win+R"],
                    ["ctrl+c", "Ctrl+C"],
                    ["ctrl+v", "Ctrl+V"],
                    ["esc", "Esc"],
                    ["enter", "Enter"],
                  ].map(([key, label]) => (
                    <button key={key} type="button" className={styles.hotkeyBtn} onClick={() => sendRemoteKey(key)}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Research Dossier Modal */}
      {selectedDossier && (
        <div className={styles.modalOverlay} onClick={() => setSelectedDossier(null)}>
          <div className={styles.modalContent} onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHeader}>
              <h3>{selectedDossier.title}</h3>
              <button
                className="icon-button"
                onClick={() => setSelectedDossier(null)}
                aria-label="Close modal"
              >
                <X size={16} />
              </button>
            </div>

            <div className={styles.modalBody}>
              <div>
                <div className={styles.dossierSectionTitle}>Executive Summary</div>
                <p style={{ margin: 0 }}>{selectedDossier.executiveSummary}</p>
              </div>

              {selectedDossier.keyInsights && selectedDossier.keyInsights.length > 0 && (
                <div>
                  <div className={styles.dossierSectionTitle}>Key Scientific Insights</div>
                  <ul style={{ margin: 0, paddingLeft: "18px" }}>
                    {selectedDossier.keyInsights.map((insight, idx) => (
                      <li key={idx} style={{ marginBottom: "4px" }}>
                        {insight}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {selectedDossier.recommendedActions && selectedDossier.recommendedActions.length > 0 && (
                <div>
                  <div className={styles.dossierSectionTitle}>Recommended Next Steps</div>
                  <ul style={{ margin: 0, paddingLeft: "18px" }}>
                    {selectedDossier.recommendedActions.map((action, idx) => (
                      <li key={idx} style={{ marginBottom: "4px" }}>
                        {action}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div>
                <div className={styles.dossierSectionTitle}>
                  Cited Academic Papers ({selectedDossier.papers?.length || 0})
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: "10px", marginTop: "8px" }}>
                  {selectedDossier.papers && selectedDossier.papers.length > 0 ? (
                    selectedDossier.papers.map((paper, idx) => (
                      <div key={idx} className={styles.paperCard}>
                        <div className={styles.paperTitle}>{paper.title}</div>
                        <div className={styles.paperAuthors}>
                          {paper.authors?.join(", ") || "Unknown authors"} · Published {paper.published.slice(0, 10)}
                        </div>
                        <div className={styles.paperSummary}>{paper.summary}</div>
                        <div className={styles.paperLinks}>
                          <a href={String(paper.url || "#")} target="_blank" rel="noopener noreferrer" className={styles.paperLink}>
                            arXiv Page <ExternalLink size={10} />
                          </a>
                          {paper.pdfUrl && (
                            <a href={paper.pdfUrl} target="_blank" rel="noopener noreferrer" className={styles.paperLink}>
                              PDF Preprint <ExternalLink size={10} />
                            </a>
                          )}
                        </div>
                      </div>
                    ))
                  ) : (
                    <p style={{ fontSize: "12px", color: "var(--muted)" }}>No direct paper preprints attached.</p>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Teach Task Modal (Workflow Builder) */}
      {showTeachModal && (
        <div className={styles.modalOverlay} onClick={() => setShowTeachModal(false)}>
          <div className={styles.modalContent} onClick={(e) => e.stopPropagation()} style={{ maxWidth: "560px" }}>
            <div className={styles.modalHeader}>
              <h3 style={{ display: "flex", alignItems: "center", gap: "7px" }}>
                <BookOpen size={17} style={{ color: "var(--coral)" }} /> Teach J.A.R.V.I.S. a Task Routine
              </h3>
              <button
                className="icon-button"
                onClick={() => setShowTeachModal(false)}
                aria-label="Close modal"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={saveTeachTask} className={styles.modalBody}>
              <div>
                <label style={{ fontSize: "12px", color: "var(--muted)", display: "block", marginBottom: 4 }}>
                  Task / Procedure Name
                </label>
                <input
                  type="text"
                  className="input"
                  style={{ width: "100%" }}
                  placeholder="e.g. Morning Sync Routine"
                  value={newTeachName}
                  onChange={(e) => setNewTeachName(e.target.value)}
                  required
                />
              </div>

              <div>
                <label style={{ fontSize: "12px", color: "var(--muted)", display: "block", marginBottom: 4 }}>
                  Trigger Phrase (Spoken or Typed)
                </label>
                <input
                  type="text"
                  className="input"
                  style={{ width: "100%" }}
                  placeholder="e.g. morning routine, daily sync"
                  value={newTeachTrigger}
                  onChange={(e) => setNewTeachTrigger(e.target.value)}
                  required
                />
              </div>

              <div>
                <label style={{ fontSize: "12px", color: "var(--muted)", display: "block", marginBottom: 4 }}>
                  Description (Optional)
                </label>
                <input
                  type="text"
                  className="input"
                  style={{ width: "100%" }}
                  placeholder="What does this taught workflow do?"
                  value={newTeachDesc}
                  onChange={(e) => setNewTeachDesc(e.target.value)}
                />
              </div>

              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                  <label style={{ fontSize: "12px", color: "var(--muted)" }}>Step-by-Step Instructions</label>
                  <button
                    type="button"
                    className="text-button"
                    style={{ fontSize: "11px", padding: "2px 6px" }}
                    onClick={() => setNewTeachSteps([...newTeachSteps, ""])}
                  >
                    <Plus size={11} /> Add Step
                  </button>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {newTeachSteps.map((step, idx) => (
                    <div key={idx} className={styles.teachTaskStepRow}>
                      <span style={{ fontSize: "11px", color: "var(--faint)", width: "18px" }}>{idx + 1}.</span>
                      <input
                        type="text"
                        className="input"
                        style={{ flex: 1 }}
                        placeholder="e.g. Check tasks for today, open YouTube search for news, etc."
                        value={step}
                        onChange={(e) => {
                          const copy = [...newTeachSteps];
                          copy[idx] = e.target.value;
                          setNewTeachSteps(copy);
                        }}
                        required
                      />
                      {newTeachSteps.length > 1 && (
                        <button
                          type="button"
                          className="icon-button"
                          onClick={() => {
                            setNewTeachSteps(newTeachSteps.filter((_, i) => i !== idx));
                          }}
                        >
                          <X size={13} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 12 }}>
                <button type="button" className="text-button" onClick={() => setShowTeachModal(false)}>
                  Cancel
                </button>
                <button type="submit" className="button" disabled={isSavingTeachTask}>
                  {isSavingTeachTask ? <Loader2 size={13} className={styles.spin} /> : "Save Taught Task"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Schedule Routine Modal */}
      {showScheduleModal && schedulingTask && (
        <div className={styles.modalOverlay}>
          <div className={styles.modalCard} style={{ maxWidth: "450px" }}>
            <div className={styles.modalHeader}>
              <div>
                <span className="eyebrow">Autonomous Scheduler</span>
                <h3 style={{ margin: "2px 0 0 0" }}>Schedule Routine</h3>
              </div>
              <button className="icon-button" onClick={() => setShowScheduleModal(false)}>
                <X size={15} />
              </button>
            </div>

            <p style={{ fontSize: "12.5px", color: "var(--muted)", margin: "0 0 14px 0", lineHeight: 1.45 }}>
              Configure when <strong>“{schedulingTask.name}”</strong> will execute autonomously on the server, even while you are away from home.
            </p>

            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ fontSize: "12px", color: "var(--ink)", fontWeight: 600 }}>Quick One-Time Triggers</div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <button
                  type="button"
                  className="button secondary"
                  style={{ fontSize: "12px", padding: "8px 10px", justifyContent: "center" }}
                  disabled={isSavingSchedule}
                  onClick={() => handleScheduleTask("one_time", 5)}
                >
                  <Clock size={13} /> In 5 Minutes
                </button>
                <button
                  type="button"
                  className="button secondary"
                  style={{ fontSize: "12px", padding: "8px 10px", justifyContent: "center" }}
                  disabled={isSavingSchedule}
                  onClick={() => handleScheduleTask("one_time", 15)}
                >
                  <Clock size={13} /> In 15 Minutes
                </button>
                <button
                  type="button"
                  className="button secondary"
                  style={{ fontSize: "12px", padding: "8px 10px", justifyContent: "center" }}
                  disabled={isSavingSchedule}
                  onClick={() => handleScheduleTask("one_time", 60)}
                >
                  <Clock size={13} /> In 1 Hour
                </button>
                <button
                  type="button"
                  className="button secondary"
                  style={{ fontSize: "12px", padding: "8px 10px", justifyContent: "center" }}
                  disabled={isSavingSchedule}
                  onClick={() => handleScheduleTask("one_time", 180)}
                >
                  <Clock size={13} /> In 3 Hours
                </button>
              </div>

              <div style={{ fontSize: "12px", color: "var(--ink)", fontWeight: 600, marginTop: 6 }}>Recurring Schedules</div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <button
                  type="button"
                  className="button secondary"
                  style={{ fontSize: "12px", padding: "8px 10px", justifyContent: "center" }}
                  disabled={isSavingSchedule}
                  onClick={() => handleScheduleTask("recurring", undefined, 60)}
                >
                  <RotateCcw size={13} /> Every 1 Hour
                </button>
                <button
                  type="button"
                  className="button secondary"
                  style={{ fontSize: "12px", padding: "8px 10px", justifyContent: "center" }}
                  disabled={isSavingSchedule}
                  onClick={() => handleScheduleTask("recurring", undefined, 1440)}
                >
                  <RotateCcw size={13} /> Daily (Every 24h)
                </button>
              </div>

              {schedulingTask.scheduleType !== "manual" && (
                <button
                  type="button"
                  className="text-button"
                  style={{ alignSelf: "flex-start", marginTop: 8, color: "var(--danger)", fontSize: "11.5px" }}
                  disabled={isSavingSchedule}
                  onClick={() => handleScheduleTask("manual")}
                >
                  Clear Schedule (Revert to Manual Trigger)
                </button>
              )}
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 14 }}>
              <button type="button" className="text-button" onClick={() => setShowScheduleModal(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Autonomous Run History Modal */}
      {showHistoryModal && (
        <div className={styles.modalOverlay}>
          <div className={styles.modalCard} style={{ maxWidth: "650px", maxHeight: "80vh", overflowY: "auto" }}>
            <div className={styles.modalHeader}>
              <div>
                <span className="eyebrow">Execution Logs</span>
                <h3 style={{ margin: "2px 0 0 0" }}>Autonomous Task History</h3>
              </div>
              <button className="icon-button" onClick={() => setShowHistoryModal(false)}>
                <X size={15} />
              </button>
            </div>

            <p style={{ fontSize: "12.5px", color: "var(--muted)", margin: "0 0 12px 0", lineHeight: 1.45 }}>
              Review all background runs and routine executions performed autonomously while you were away from home.
            </p>

            {taskRuns.length === 0 ? (
              <p style={{ fontSize: "12.5px", color: "var(--muted)", fontStyle: "italic", margin: "16px 0" }}>
                No task runs recorded yet. Run a routine or wait for a scheduled trigger.
              </p>
            ) : (
              <table className={styles.historyTable}>
                <thead>
                  <tr>
                    <th>Task</th>
                    <th>Trigger</th>
                    <th>Executed At</th>
                    <th>Status</th>
                    <th>Result</th>
                  </tr>
                </thead>
                <tbody>
                  {taskRuns.map((run) => (
                    <tr key={run.id}>
                      <td style={{ fontWeight: 600 }}>{run.taskName}</td>
                      <td>
                        <span style={{ fontSize: "11px", color: "var(--muted)", textTransform: "capitalize" }}>
                          {run.triggeredBy}
                        </span>
                      </td>
                      <td style={{ fontSize: "11px", color: "var(--muted)" }}>
                        {new Date(run.executedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                      </td>
                      <td>
                        <span className={`${styles.statusPill} ${styles[run.status]}`}>
                          {run.status}
                        </span>
                      </td>
                      <td style={{ fontSize: "11px", color: "var(--muted)", maxWidth: "160px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {run.summary || `${run.stepResults.length} steps`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 14 }}>
              <button type="button" className="button" onClick={() => setShowHistoryModal(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Voice Stage — the full glass command deck. Same brain, same tools,
          same conversation as the chat; pure presentation layer. */}
      <JarvisVoiceStage
        open={voiceStageOpen}
        onClose={closeVoiceStage}
        isListening={isListening}
        isRequestingMic={isRequestingMic}
        isStreaming={isStreaming}
        isSpeaking={isSpeaking}
        transcript={voiceTranscript}
        lastReply={lastAssistantReply}
        analysisIntent={analysisIntent}
        planSteps={planSteps}
        activeActivity={activeToolActivity}
        speechSupported={speechSupported}
        onToggleMic={togglePushToTalk}
        onStopSpeaking={stopSpeaking}
        onStopGeneration={handleStopGeneration}
        onSend={(text) => void handleSend(text, undefined, { fromVoice: true })}
        mode={voiceMode}
        onModeChange={setVoiceMode}
        continuousVoice={continuousVoice}
        setContinuousVoice={setContinuousVoice}
        wakeWordEnabled={wakeWordEnabled}
        setWakeWordEnabled={setWakeWordEnabled}
        wakeWord={wakeWord}
        setWakeWord={setWakeWord}
        noiseCancellation={noiseCancellation}
        setNoiseCancellation={setNoiseCancellation}
        responseStyle={responseStyle}
        setResponseStyle={setResponseStyle}
        voiceId={neuralVoicePersona}
        setVoiceId={setNeuralVoicePersona}
        voiceVolume={voiceVolume}
        setVoiceVolume={setVoiceVolume}
        voiceOutputEnabled={voiceOutputEnabled}
        setVoiceOutputEnabled={setVoiceOutputEnabled}
        deviceTarget={deviceTarget}
        setDeviceTarget={setDeviceTarget}
        screenImage={screenImage}
        isCapturingScreen={isCapturingScreen}
        onCaptureScreen={() => void captureScreen()}
        recentCommands={recentCommands}
      />
    </div>
  );
}
