"use client";

import { useCallback, useEffect, useState } from "react";
import type { AutonomousMission, ComputerUseLogRecord } from "@/lib/computer-use-types";
import { missionSourceUrl } from "@/lib/mission-verification";
import styles from "./mission-workspace.module.css";

function errorText(error: unknown) {
  return error instanceof Error ? error.message : "Mission request failed";
}

export function MissionMonitor() {
  const [missions, setMissions] = useState<AutonomousMission[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [logs, setLogs] = useState<ComputerUseLogRecord[]>([]);
  const [goal, setGoal] = useState("");
  const [expectedOutcome, setExpectedOutcome] = useState("");
  const [historyQuery, setHistoryQuery] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<"start" | "pause" | "resume" | "cancel" | null>(null);
  const selected = missions.find(m => m.id === selectedId) || missions[0];

  const load = useCallback(async (signal?: AbortSignal, requestedId?: string) => {
    try {
      const response = await fetch("/api/computer-use/missions?limit=30", { signal, cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not read mission checkpoints");
      const nextMissions = (payload.missions || []) as AutonomousMission[];
      const id = requestedId || selectedId || nextMissions[0]?.id;
      setMissions(nextMissions);
      if (id) {
        const detail = await fetch(`/api/computer-use/missions/${encodeURIComponent(id)}`, { signal, cache: "no-store" });
        const record = await detail.json();
        if (!detail.ok) throw new Error(record.error || "Could not read mission evidence");
        setLogs(record.logs || []);
        setMissions(current => current.map(m => m.id === id ? record.mission : m));
      } else {
        setLogs([]);
      }
      setError("");
    } catch (e) {
      if (!signal?.aborted) setError(errorText(e));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [selectedId]);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      await load(controller.signal);
      if (!controller.signal.aborted) timer = setTimeout(poll, document.visibilityState === "visible" ? 5000 : 30000);
    };
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [load]);

  async function action(kind: "start" | "pause" | "resume" | "cancel") {
    if (busy || (kind !== "start" && !selected)) return;
    setBusy(kind);
    setError("");
    try {
      const response = await fetch(kind === "start" ? "/api/computer-use/missions" : `/api/computer-use/missions/${encodeURIComponent(selected!.id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(kind === "start"
          ? { goal: goal.trim(), expectedOutcome: expectedOutcome.trim(), inputMode: "agent_owned", mode: "interactive", userAway: false }
          : { action: kind }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Mission action failed");
      if (kind === "start") {
        setSelectedId(result.mission.id);
        setGoal("");
        setExpectedOutcome("");
      }
      await load(undefined, kind === "start" ? result.mission.id : selected!.id);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }

  const total = selected?.plannedSubtasks.reduce((sum, task) => sum + task.actions.length, 0) || 0;
  const completed = selected?.plannedSubtasks.reduce((sum, task) => sum + task.completedActions, 0) || 0;
  const expected = selected?.plannedSubtasks.flatMap(task => task.actions).find(step => step.action === "extract_data")?.expectedResult;
  const legacy = Boolean(selected && !expected?.trim());
  const evidence = logs.find(log => log.actionType === "extract_data" && log.result.verification?.verified);
  const evidenceItems = (evidence?.result.output as { items?: unknown } | undefined)?.items;
  const visibleMissions = missions.filter(m => `${m.goal} ${m.status}`.toLowerCase().includes(historyQuery.toLowerCase()));
  const queueDepth = missions.filter(m => m.status === "queued").length;

  return <section className="mission-monitor" aria-label="Mission checkpoints">
    <div className="mission-monitor-heading"><div><p className="mission-eyebrow">VERIFIED EXECUTION</p><h2>Research missions</h2><p>Fetch public HTTPS pages and check observed text. This cannot use signed-in pages, control a desktop, or scan beyond the fetched excerpt.</p><p>Device: server-side fetch · Scope: public page read · Approvals: none for this read-only mission</p></div><span className="mission-capability">Public-page research</span></div>
    <form onSubmit={e => { e.preventDefault(); void action("start"); }} className={styles.missionForm}>
      <label htmlFor="mission-goal">Objective with public HTTPS source URL<input id="mission-goal" maxLength={2000} value={goal} onChange={e => setGoal(e.target.value)} placeholder="Check https://example.com/report for the published result" required /></label>
      <label htmlFor="mission-expected">Text the fetched excerpt must contain<input id="mission-expected" minLength={3} maxLength={160} value={expectedOutcome} onChange={e => setExpectedOutcome(e.target.value)} placeholder="A short literal phrase visible near the start of the page" required /></label>
      <p className={styles.helper}>Verification checks a case-insensitive phrase in the first 1,500 characters of readable page text. A missing phrase pauses the mission for review.</p>
      <button className="button button-primary" disabled={busy !== null || !missionSourceUrl(goal) || expectedOutcome.trim().length < 3}>{busy === "start" ? "Starting…" : "Start research"}</button>
    </form>
    {error && <p role="alert" className="mission-error">{error} <button type="button" onClick={() => void load()}>Retry</button></p>}
    {loading && <p role="status" className="mission-muted">Loading mission history…</p>}
    {selected ? <div className="mission-run">
      <div className={`mission-run-toolbar ${styles.monitorToolbar}`}><label>Find a mission<input type="search" value={historyQuery} onChange={e => setHistoryQuery(e.target.value)} placeholder="Search objective or status" /></label><label>Mission<select aria-label="Mission to inspect" value={selected.id} onChange={e => { setSelectedId(e.target.value); setLogs([]); }}>{(visibleMissions.some(m => m.id === selected.id) ? visibleMissions : [selected, ...visibleMissions]).map(m => <option value={m.id} key={m.id}>{m.goal.slice(0, 80)} · {m.status}</option>)}</select></label><span role="status">{selected.status} · {completed}/{total} {legacy ? "recorded steps" : "verified steps"}{queueDepth > 0 ? ` · ${queueDepth} queued` : ""}</span><div>{selected.status === "running" && <button disabled={busy !== null} onClick={() => void action("pause")}>{busy === "pause" ? "Pausing…" : "Pause"}</button>}{selected.status === "paused" && <button disabled={busy !== null} onClick={() => void action("resume")}>{busy === "resume" ? "Retrying…" : selected.error ? "Retry step" : "Resume"}</button>}{["running", "paused", "planning", "queued"].includes(selected.status) && <button disabled={busy !== null} onClick={() => void action("cancel")}>{busy === "cancel" ? "Stopping…" : "Stop mission"}</button>}</div></div>
      {legacy && <p className={styles.legacyNotice} role="status"><strong>{selected.status === "completed" ? "Legacy completion; outcome unverified." : "Legacy mission; outcome unverified."}</strong> This run has no stored expected text, so its recorded steps cannot prove the result.</p>}
      <progress value={completed} max={total || 1} aria-label={legacy ? "Recorded mission progress" : "Verified mission progress"} />
      <p className={styles.missionCriterion}><strong>Objective:</strong> {selected.goal}<br /><strong>Expected excerpt text:</strong> {expected || "No criterion stored for this legacy mission"}</p>
      {selected.error && <p role="alert" className="mission-error">{selected.error}</p>}
      <ol className="mission-checkpoints">{selected.plannedSubtasks.map(task => <li key={task.id}><strong>{task.title}</strong><span>{task.completedActions}/{task.actions.length} {legacy ? "recorded" : "verified"}</span><ol>{task.actions.map((step, i) => <li key={step.id}><span>{i < task.completedActions ? (legacy ? "Recorded" : "Verified") : "Pending"}</span> {step.description}{step.expectedResult && <small>Expected text: {step.expectedResult}</small>}</li>)}</ol></li>)}</ol>
      {selected.currentScreen && <div className="mission-evidence"><strong>Last fetched source: {selected.currentScreen.title}</strong><p>{selected.currentScreen.url.startsWith("https://") ? <a href={selected.currentScreen.url} target="_blank" rel="noopener noreferrer">{selected.currentScreen.url}</a> : selected.currentScreen.url}</p><p>{selected.currentScreen.contentSnippet?.slice(0, 1500)}</p><small>Fetched {new Date(selected.currentScreen.capturedAt).toLocaleString()} · HTML text observation</small></div>}
      {evidence && <div className="mission-evidence"><strong>Verified extraction</strong><p>{typeof evidenceItems === "string" ? evidenceItems.slice(0, 1500) : JSON.stringify(evidenceItems ?? evidence.result.output ?? "No structured items returned").slice(0, 1500)}</p><small>{new Date(evidence.executedAt).toLocaleString()}</small></div>}
      <details><summary>Execution log · {logs.length} recent records</summary>{logs.map(log => <div className="mission-log" key={log.id}><time>{new Date(log.executedAt).toLocaleTimeString()}</time><strong>{log.actionPayload.description}</strong><span>{log.result.verification?.verified ? "Verified" : "Unverified"} · {log.result.durationMs} ms</span>{(log.result.verification?.reason || log.result.error) && <p>{log.result.verification?.reason || log.result.error}</p>}</div>)}</details>
      {selected.debrief && (legacy ? <details><summary>Legacy debrief · unverified</summary><p>{selected.debrief.summary}</p></details> : <p className="mission-evidence">{selected.debrief.summary}</p>)}
    </div> : !loading && <p className="mission-muted">No missions yet. Give a concrete public source and a phrase to verify.</p>}
  </section>;
}
