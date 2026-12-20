"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, CircleDashed, Loader2, Play, Pause, Send, Square } from "lucide-react";
import styles from "./deep-work-panel.module.css";
import { controlFetch } from "@/lib/control-fetch";
import { FullAccessButton, useControlSession } from "@/components/control-session";

// Local mirrors of the server types — the store is server-only.
type MissionStatus = "planning" | "queued" | "running" | "paused" | "awaiting_input" | "completed" | "failed" | "cancelled";
type StageStatus = "pending" | "running" | "completed" | "failed" | "skipped";
type DeepWorkMission = {
  id: string;
  objective: string;
  title: string;
  missionType: string;
  source: string;
  status: MissionStatus;
  statusNote?: string;
  operatorAnswer?: string;
  createdAt: string;
  updatedAt: string;
  budgetMinutes: number;
  desktopControl: boolean;
};
type DeepWorkStage = {
  id: string;
  idx: number;
  agent: string;
  title: string;
  status: StageStatus;
  output?: string;
  artifact?: string;
  note?: string;
  attempts: number;
  durationMs?: number;
};
type DeepWorkEventRow = { seq: number; missionId: string; stageId?: string; at: number; event: { type: string; [key: string]: unknown } };

const AGENT_LABELS: Record<string, string> = {
  researcher: "SCOUT · Researcher",
  journalist: "PRESS · Journalist",
  engineer: "FORGE · Engineer",
  operator: "HANDS · Operator",
  analyst: "LEDGER · Data Analyst",
  synthesist: "DEBRIEF · Synthesist",
};

const CHIP_CLASS: Record<MissionStatus, string> = {
  planning: "dwChipQueued",
  queued: "dwChipQueued",
  running: "dwChipRunning",
  paused: "dwChipPaused",
  awaiting_input: "dwChipAwaitingInput",
  completed: "dwChipCompleted",
  failed: "dwChipFailed",
  cancelled: "dwChipCancelled",
};

const DOT_CLASS: Record<StageStatus, string> = {
  pending: "dwStageDotPending",
  running: "dwStageDotRunning",
  completed: "dwStageDotCompleted",
  failed: "dwStageDotFailed",
  skipped: "dwStageDotPending",
};

function eventLine(event: DeepWorkEventRow["event"]): string {
  switch (event.type) {
    case "analysis": return String(event.intent || "Analyzing…");
    case "tool_start": return String(event.label || `${event.tool}…`);
    case "tool_result": {
      const result = event.result as { ok?: boolean; error?: { message?: string } } | undefined;
      if (result?.ok === false) return `✗ ${result.error?.message || "tool failed"}`;
      return `✓ ${String(event.tool || "tool")} done`;
    }
    case "text_delta": return String(event.text || "");
    case "task_status": return `Mission ${String(event.status || "")}`;
    case "error": return `Error: ${String(event.message || "")}`;
    case "done": return "";
    default: return "";
  }
}

function clock(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function DeepWorkPanel({ source = "work" }: { source?: "chat" | "voice" | "work" }) {
  const device = useControlSession();
  const [missions, setMissions] = useState<DeepWorkMission[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [detail, setDetail] = useState<{ mission: DeepWorkMission; stages: DeepWorkStage[]; events: DeepWorkEventRow[] } | null>(null);
  const [objective, setObjective] = useState("");
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [focus, setFocus] = useState("auto");
  const [budgetMinutes, setBudgetMinutes] = useState(240);
  const [desktopControl, setDesktopControl] = useState(false);
  const feedRef = useRef<HTMLDivElement>(null);
  const selectedRef = useRef("");
  useEffect(() => { selectedRef.current = selectedId; }, [selectedId]);

  const loadList = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await fetch("/api/jarvis/deep-work?limit=30", { signal, cache: "no-store" });
      const body = await res.json();
      if (!res.ok || !body.ok) throw new Error(body.error || "Could not load missions");
      setMissions(body.missions || []);
    } catch (e) {
      if (!signal?.aborted) setError(e instanceof Error ? e.message : "Could not load missions");
    }
  }, []);

  const loadDetail = useCallback(async (id: string, signal?: AbortSignal) => {
    try {
      const res = await fetch(`/api/jarvis/deep-work/${id}`, { signal, cache: "no-store" });
      const body = await res.json();
      if (!res.ok || !body.ok) throw new Error(body.error || "Could not load mission");
      if (!signal?.aborted && selectedRef.current === id) setDetail({ mission: body.mission, stages: body.stages || [], events: body.events || [] });
    } catch (e) {
      if (!signal?.aborted) setError(e instanceof Error ? e.message : "Could not load mission");
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const initial = setTimeout(() => void loadList(controller.signal), 0);
    const timer = setInterval(() => { if (document.visibilityState === "visible") void loadList(controller.signal); }, 15000);
    return () => { controller.abort(); clearTimeout(initial); clearInterval(timer); };
  }, [loadList]);

  useEffect(() => {
    if (!selectedId) return;
    const controller = new AbortController();
    const initial = setTimeout(() => void loadDetail(selectedId, controller.signal), 0);
    const poll = setInterval(() => { if (document.visibilityState === "visible") void loadDetail(selectedId, controller.signal); }, 5000);
    // Live stage progress via SSE; the mission keeps streaming even when the tab idles.
    const source = new EventSource(`/api/jarvis/deep-work/${selectedId}/stream`);
    source.onmessage = (message) => {
      try {
        const row = JSON.parse(message.data) as DeepWorkEventRow;
        if (row.seq < 0) { void loadDetail(selectedId, controller.signal); return; }
        setDetail(prev => prev ? {
          ...prev,
          events: [...prev.events.filter(e => e.seq !== row.seq), row].sort((a, b) => a.seq - b.seq).slice(-600),
        } : prev);
      } catch { /* Ignore malformed frames. */ }
    };
    source.addEventListener("close", () => { source.close(); void loadDetail(selectedRef.current); void loadList(); });
    source.onerror = () => { /* EventSource retries on its own; polling covers the gaps. */ };
    return () => { controller.abort(); clearTimeout(initial); clearInterval(poll); source.close(); };
  }, [selectedId, loadDetail, loadList]);

  useEffect(() => {
    const feed = feedRef.current;
    if (feed) feed.scrollTop = feed.scrollHeight;
  }, [detail?.events.length]);

  async function launch() {
    if (!objective.trim()) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const res = await controlFetch("/api/jarvis/deep-work", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ objective: objective.trim(), source, focus, budgetMinutes, desktopControl }),
      });
      const body = await res.json();
      if (!res.ok || !body.ok) throw new Error(body.error || "The mission could not be started");
      setObjective("");
      setNotice("Mission planned and queued — live progress below.");
      await loadList();
      setSelectedId(body.mission.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The mission could not be started");
    } finally {
      setBusy(false);
    }
  }

  async function act(action: string, extra: Record<string, string> = {}) {
    if (!selectedId) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const res = await controlFetch(`/api/jarvis/deep-work/${selectedId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...extra, desktopControl: ["resume", "answer"].includes(action) && desktopControl }),
      });
      const body = await res.json();
      if (!res.ok || !body.ok) throw new Error(body.error || "The mission could not be updated");
      setNotice(`Mission ${action === "answer" ? "answer sent and resumed" : `${action}ed`}.`);
      setAnswer("");
      await Promise.all([loadList(), loadDetail(selectedId)]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The mission could not be updated");
    } finally {
      setBusy(false);
    }
  }

  const mission = detail?.mission.id === selectedId ? detail.mission : undefined;
  const active = mission && ["planning", "queued", "running", "paused", "awaiting_input"].includes(mission.status);

  return (
    <div className="mission-panel">
      <div className="mission-panel-title">
        <div>
          <p className="mission-eyebrow">LONG-HAUL AUTONOMY</p>
          <h2>Deep work missions</h2>
        </div>
        <CircleDashed size={20} />
      </div>
      <p className="mission-muted">Give Jarvis an objective. Research, writing, software and desktop specialists work in stages with tool evidence and checkpoints. Keep this computer and the app server running. Research resumes after a restart; interrupted desktop actions wait for your review.</p>
      {error && <div className="mission-error" role="alert">{error}</div>}
      {notice && <p className="mission-notice" role="status">{notice}</p>}
      <div className={styles.dwOptions}>
        <label>Focus <select aria-label="Mission focus" value={focus} onChange={e => setFocus(e.target.value)}>
          <option value="auto">Choose specialists automatically</option><option value="research">Research</option><option value="journalism">Writing</option><option value="software">Software</option><option value="desktop">Desktop</option><option value="analysis">Data analysis</option>
        </select></label>
        <label>Time budget <select aria-label="Mission time budget" value={budgetMinutes} onChange={e => setBudgetMinutes(Number(e.target.value))}>
          <option value={30}>30 minutes</option><option value={60}>1 hour</option><option value={240}>4 hours</option><option value={480}>8 hours</option>
        </select></label>
        <label><input type="checkbox" checked={desktopControl} onChange={e => setDesktopControl(e.target.checked)} />Allow desktop control for this mission</label>
        <FullAccessButton compact />
      </div>
      {desktopControl && device.session?.scope !== "control" && <p className="mission-muted">Start device access above before launching or resuming desktop work.</p>}

      <form className="mission-task-form dwLaunch" onSubmit={e => { e.preventDefault(); void launch(); }}>
        <textarea
          aria-label="Mission objective"
          value={objective}
          maxLength={4000}
          onChange={e => setObjective(e.target.value)}
          placeholder="e.g. While I'm out: research the state of on-device AI, write a full report with sources, and save it to my files…"
        />
        <button className="button button-primary" disabled={busy || !objective.trim()}>
          {busy ? <Loader2 size={16} className={styles.dwSpin} /> : <Play size={16} />} Launch mission
        </button>
      </form>

      <div className={styles.dwLayout}>
        <div className={styles.dwList} aria-label="Missions">
          {missions.length === 0 && <p className="mission-empty">No missions yet. Launch one above, or tell Jarvis &ldquo;start a deep work mission on…&rdquo; from any mode.</p>}
          {missions.map(m => (
            <button key={m.id} className={styles.dwMissionCard} data-active={m.id === selectedId} onClick={() => setSelectedId(m.id)}>
              <p className={styles.dwMissionTitle}>{m.title}</p>
              <div className={styles.dwMeta}>
                <span className={`${styles.dwChip} ${styles[CHIP_CLASS[m.status]] || ""}`}>{m.status.replace("_", " ")}</span>
                <span>{m.missionType}</span>
                <span>{m.budgetMinutes} min</span>
                <span>{new Date(m.createdAt).toLocaleString()}</span>
              </div>
            </button>
          ))}
        </div>

        <div>
          {mission ? (
            <>
              <div className="mission-panel-title">
                <div>
                  <p className="mission-eyebrow">{mission.missionType.toUpperCase()} · {mission.id}</p>
                  <h2>{mission.title}</h2>
                </div>
              </div>
              {mission.statusNote && <p className="mission-muted" role="status">{mission.statusNote}</p>}
              <div className={styles.dwControls}>
                {mission.status === "running" && <button className="button button-ghost" disabled={busy} onClick={() => void act("pause")}><Pause size={15} /> Pause after stage</button>}
                {["paused", "awaiting_input"].includes(mission.status) && <button className="button button-primary" disabled={busy} onClick={() => void act("resume")}><Play size={15} /> Resume</button>}
                {active && <button className="button button-ghost" disabled={busy} onClick={() => void act("cancel")}><Square size={15} /> Cancel</button>}
              </div>
              {mission.status === "awaiting_input" && (
                <form className="mission-task-form" onSubmit={e => { e.preventDefault(); if (answer.trim()) void act("answer", { answer: answer.trim() }); }}>
                  <input aria-label="Answer to the mission" value={answer} maxLength={2000} onChange={e => setAnswer(e.target.value)} placeholder="The mission is waiting on you — type guidance or 'retry'…" />
                  <button className="button button-primary" disabled={busy || !answer.trim()}><Send size={15} /> Send &amp; resume</button>
                </form>
              )}

              <div className={styles.dwStages}>
                {detail?.stages.map(stage => (
                  <article key={stage.id} className={styles.dwStage}>
                    <div className={styles.dwStageHead}>
                      <span className={`${styles.dwStageDot} ${styles[DOT_CLASS[stage.status]] || styles.dwStageDotPending}`} />
                      <strong>{stage.idx + 1}. {stage.title}</strong>
                      <span className={styles.dwAgent}>{AGENT_LABELS[stage.agent] || stage.agent}</span>
                      {stage.status === "running" && <Loader2 size={14} className={styles.dwSpin} />}
                      {stage.status === "completed" && <CheckCircle2 size={14} />}
                      {stage.durationMs ? <span className={styles.dwAgent}>{Math.round(stage.durationMs / 1000)}s · attempt {stage.attempts}</span> : null}
                    </div>
                    {stage.note && <p className="mission-muted">{stage.note}</p>}
                    {stage.artifact && <p className={styles.dwArtifact}>📄 {stage.artifact}</p>}
                    {stage.output && (
                      <details>
                        <summary className="mission-muted">Stage result</summary>
                        <p className={styles.dwArtifact}>{stage.output.slice(0, 4000)}</p>
                      </details>
                    )}
                  </article>
                ))}
              </div>

              <div className={styles.dwFeed} ref={feedRef} aria-label="Live mission feed">
                {(detail?.events || []).map(row => {
                  const line = eventLine(row.event);
                  if (!line) return null;
                  return <span key={row.seq} className={styles.dwFeedLine}><span className={styles.dwFeedTime}>{clock(row.at)}</span>{line}</span>;
                })}
                {detail && detail.events.length === 0 && <span className={styles.dwFeedLine}>Waiting for mission activity…</span>}
              </div>
            </>
          ) : (
            <p className="mission-empty">Select a mission to see its stage timeline, artifacts and live feed.</p>
          )}
        </div>
      </div>
    </div>
  );
}
