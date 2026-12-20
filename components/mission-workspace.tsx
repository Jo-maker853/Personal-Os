"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AlarmClock, ArrowUpRight, CheckCircle2, Circle, LayoutGrid, Pencil, RefreshCw, Sparkles, Target, Trash2, X } from "lucide-react";
import type { ContentOsState, ContentTodayTask } from "@/lib/content-os-store";
import { RubricWorkWindow } from "@/components/rubric-work-window";
import { MissionMonitor } from "@/components/mission-monitor";
import { DeepWorkPanel } from "@/components/deep-work-panel";
import { useLocalPreference } from "@/components/use-local-preference";
import styles from "./mission-workspace.module.css";

type Plan = { objective: string; outcome: string; notes: string; focusId: string };
const defaultPlan: Plan = { objective: "", outcome: "", notes: "", focusId: "" };
function normalizePlan(value: unknown): Plan {
  const v = (value && typeof value === "object" ? value : {}) as Partial<Plan>;
  return Object.fromEntries(Object.keys(defaultPlan).map(key => [key, typeof v[key as keyof Plan] === "string" ? v[key as keyof Plan]!.slice(0, 16000) : ""])) as Plan;
}
type WorkResponse = { data: ContentOsState; queue: number; ai: { provider: string; configured: boolean; model: string } };
type Priority = "low" | "normal" | "high";
const PRIORITY_RANK: Record<Priority, number> = { high: 0, normal: 1, low: 2 };

function localToday(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}
function isOverdue(task: ContentTodayTask): boolean {
  return task.status === "open" && Boolean(task.due) && task.due! < localToday();
}
function formatClock(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

const FOCUS_SECONDS = 25 * 60;
const BREAK_SECONDS = 5 * 60;

export function MissionWorkspace() {
  const [work, setWork] = useState<WorkResponse | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [title, setTitle] = useState("");
  const [newPriority, setNewPriority] = useState<Priority>("normal");
  const [newDue, setNewDue] = useState("");
  const [view, setView] = useState<"plan" | "execute" | "review" | "deepwork" | "studio">("execute");
  const [plan, setPlan] = useLocalPreference("work-mission-plan-v1", defaultPlan, normalizePlan);
  const [updatedAt, setUpdatedAt] = useState("");
  const [notice, setNotice] = useState("");
  const [editId, setEditId] = useState("");
  const [editTitle, setEditTitle] = useState("");
  const newTaskRef = useRef<HTMLInputElement>(null);
  const audioRef = useRef<AudioContext | null>(null);
  const [timer, setTimer] = useState<{ remaining: number; running: boolean; mode: "focus" | "break"; cycles: number }>({ remaining: FOCUS_SECONDS, running: false, mode: "focus", cycles: 0 });
  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch("/api/work", { signal, cache: "no-store" });
      if (!response.ok) throw new Error(`Workspace unavailable (${response.status})`);
      setWork(await response.json()); setError(""); setUpdatedAt(new Date().toLocaleTimeString());
    } catch (e) { if (!signal?.aborted) setError(e instanceof Error ? e.message : "Could not load workspace"); }
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    // External-store hydration; subsequent updates follow server responses.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load(controller.signal);
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(controller.signal); }, 30000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [load]);
  useEffect(() => {
    if (!timer.running) return;
    const id = setInterval(() => {
      setTimer(t => {
        if (t.remaining > 1) return { ...t, remaining: t.remaining - 1 };
        const nextMode = t.mode === "focus" ? "break" : "focus";
        return { remaining: nextMode === "break" ? BREAK_SECONDS : FOCUS_SECONDS, running: true, mode: nextMode, cycles: t.mode === "focus" ? t.cycles + 1 : t.cycles };
      });
    }, 1000);
    return () => clearInterval(id);
  }, [timer.running]);
  useEffect(() => {
    // Countdown phases flip inside the interval above; beep on each completed focus block.
    if (timer.cycles === 0) return;
    try {
      audioRef.current ??= new AudioContext();
      const ctx = audioRef.current;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain); gain.connect(ctx.destination);
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.9);
      osc.start(); osc.stop(ctx.currentTime + 1);
    } catch { /* Audio unavailable; the timer text still signals completion. */ }
  }, [timer.cycles]);
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "n" || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      e.preventDefault();
      newTaskRef.current?.focus();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  async function mutate(action: string, payload: Record<string, string | null>) {
    setPending(true); setNotice("");
    try {
      const response = await fetch("/api/work", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...payload }) });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.error || "The change could not be saved");
      await load(); setNotice(action === "add_task" ? "Task added to your plan." : action === "delete_task" ? "Task removed." : "Task updated.");
      return true;
    } catch (e) { setError(e instanceof Error ? e.message : "Save failed"); return false; }
    finally { setPending(false); }
  }
  const tasks = work?.data.tasks || [];
  const open = tasks.filter(t => t.status === "open");
  const done = tasks.filter(t => t.status === "done");
  const sortedOpen = [...open].sort((a, b) =>
    (PRIORITY_RANK[a.priority ?? "normal"] - PRIORITY_RANK[b.priority ?? "normal"]) ||
    String(a.due ?? "9999-12-31").localeCompare(String(b.due ?? "9999-12-31")) ||
    b.created_at.localeCompare(a.created_at));
  const focus = open.find(t => t.id === plan.focusId);
  const timerLabel = timer.mode === "focus" ? "Focus block" : "Break";
  return <main className="mission-workspace">
    <header className="mission-hero">
      <div><p className="mission-eyebrow"><span /> JARVIS / WORKSPACE</p><h1>Make room for<br /><em>meaningful work.</em></h1><p>Plan the outcome. Execute with intention. Review the evidence.</p></div>
      <div className="mission-hero-aside"><div className="mission-orbit" aria-hidden="true"><Target size={40} /></div><span>{work?.ai.configured ? `${work.ai.provider} connected` : "Local planning available"}</span><small>{updatedAt ? `Last synced ${updatedAt}` : "Connecting to workspace…"}</small></div>
    </header>
    <div className="mission-stats"><div><span>OPEN TASKS</span><strong>{open.length}</strong></div><div><span>COMPLETED</span><strong>{done.length}</strong></div><div><span>COLLECTION JOBS</span><strong>{work?.queue ?? "—"}</strong></div><div><span>YOUR FOCUS</span><strong className="mission-focus-label">{focus?.title || "Choose one priority"}</strong></div></div>
    <div className="mission-toolbar"><nav aria-label="Workspace views">{(["plan", "execute", "review", "deepwork", "studio"] as const).map(item => <button key={item} aria-current={view === item ? "page" : undefined} onClick={() => setView(item)}>{item === "studio" ? "Content studio" : item === "deepwork" ? "Deep work" : item.charAt(0).toUpperCase() + item.slice(1)}</button>)}</nav><button className="button button-ghost" onClick={() => void load()} aria-label="Refresh workspace"><RefreshCw size={16} /></button></div>
    {error && <div className="mission-error" role="alert">{error} <button onClick={() => void load()}>Retry</button></div>}
    <p className="mission-notice" role="status">{notice}</p>
    {view === "studio" ? <section className="legacy-studio"><p className="mission-muted">Your existing research, drafts, scheduling, repositories, agents, and content tools.</p><RubricWorkWindow isStandalone /></section> : view === "deepwork" ? <DeepWorkPanel /> : <div className="mission-columns">
      <div className={styles.mainColumn}><section className="mission-panel">
        <div className="mission-panel-title"><div><p className="mission-eyebrow">{view === "review" ? "CLOSE THE LOOP" : "MISSION CONTROL"}</p><h2>{view === "review" ? "Review your work" : view === "execute" ? "Execution queue" : "Your plan"}</h2></div><LayoutGrid size={20} /></div>
        {view === "plan" && <div className="mission-plan-fields"><label>What outcome matters today?<input maxLength={240} value={plan.objective} onChange={e => setPlan({ ...plan, objective: e.target.value })} placeholder="Define the outcome you want to achieve" /></label><label>How will you verify it?<textarea value={plan.outcome} onChange={e => setPlan({ ...plan, outcome: e.target.value })} placeholder="Acceptance criteria, evidence, and constraints" rows={3} /></label><small>Plan and notes are saved in this browser. Tasks sync to the workspace.</small></div>}
        {view !== "review" && <form className="mission-task-form" onSubmit={async e => { e.preventDefault(); if (title.trim() && await mutate("add_task", { title: title.trim(), priority: newPriority, due: newDue || null })) { setTitle(""); setNewDue(""); setNewPriority("normal"); } }}>
          <input ref={newTaskRef} aria-label="New task" value={title} onChange={e => setTitle(e.target.value)} maxLength={240} placeholder="Add a concrete next step…  (press N to jump here)" required />
          <select aria-label="Priority" value={newPriority} onChange={e => setNewPriority(e.target.value as Priority)}><option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option></select>
          <input aria-label="Due date" type="date" value={newDue} onChange={e => setNewDue(e.target.value)} />
          <button className="button button-primary" disabled={pending || !title.trim()}>Add task</button>
        </form>}
        <div className="mission-task-list">{(view === "review" ? done : sortedOpen).map(task => (
          <article className="mission-task" key={task.id}>
            <button className="task-state" disabled={pending} aria-label={`${task.status === "done" ? "Reopen" : "Complete"} ${task.title}`} onClick={() => void mutate("toggle_task", { id: task.id })}>{task.status === "done" ? <CheckCircle2 size={21} /> : <Circle size={21} />}</button>
            <div>
              {editId === task.id ? <form className="mission-edit-row" onSubmit={async e => { e.preventDefault(); if (await mutate("update_task", { id: task.id, title: editTitle })) setEditId(""); }}>
                <input aria-label="Task title" value={editTitle} autoFocus onChange={e => setEditTitle(e.target.value)} onKeyDown={e => { if (e.key === "Escape") setEditId(""); }} maxLength={240} />
                <button className="button button-primary" disabled={pending}>Save</button>
                <button type="button" aria-label="Cancel editing" onClick={() => setEditId("")}><X size={14} /></button>
              </form> : <strong>{task.title}{task.priority && task.priority !== "normal" ? <span className={`mission-priority mission-priority-${task.priority}`}>{task.priority}</span> : null}{isOverdue(task) ? <span className="mission-priority mission-priority-overdue">overdue</span> : null}</strong>}
              <small className="mission-task-meta">
                {task.due ? <span className={isOverdue(task) ? "mission-overdue" : undefined}>Due {task.due}</span> : "No due date"}
                <span>· Added {new Date(task.created_at).toLocaleDateString()}</span>
              </small>
            </div>
            {task.status === "open" && !editId && <div className="mission-task-tools">
              <select aria-label={`Priority for ${task.title}`} disabled={pending} value={task.priority ?? "normal"} onChange={e => void mutate("update_task", { id: task.id, priority: e.target.value })}><option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option></select>
              <input aria-label={`Due date for ${task.title}`} type="date" disabled={pending} value={task.due ?? ""} onChange={e => void mutate("update_task", { id: task.id, due: e.target.value || null })} />
              <button className="mission-icon-button" aria-label={`Edit ${task.title}`} disabled={pending} onClick={() => { setEditId(task.id); setEditTitle(task.title); }}><Pencil size={14} /></button>
              <button className="mission-icon-button mission-icon-danger" aria-label={`Delete ${task.title}`} disabled={pending} onClick={() => void mutate("delete_task", { id: task.id })}><Trash2 size={14} /></button>
              <button className="mission-focus-button" aria-pressed={plan.focusId === task.id} onClick={() => setPlan({ ...plan, focusId: plan.focusId === task.id ? "" : task.id })}>{plan.focusId === task.id ? "In focus" : "Focus"}</button>
            </div>}
          </article>))}</div>
        {!(view === "review" ? done : sortedOpen).length && <p className="mission-empty">{view === "review" ? "Completed tasks will appear here for review." : "A clear queue. Add your first next step above."}</p>}
      </section>{view !== "plan" && <MissionMonitor />}</div>
      <aside className="mission-side">
        <section className="mission-panel mission-timer" aria-label="Focus timer">
          <div className="mission-timer-head"><AlarmClock size={18} /><p className="mission-eyebrow">{timerLabel.toUpperCase()}{focus ? ` · ${focus.title}` : ""}</p></div>
          <p className="mission-timer-time" role="timer" aria-live="off">{formatClock(timer.remaining)}</p>
          <p className="mission-muted">{timer.mode === "focus" ? "One 25-minute block on your focus task." : "Five minutes. Look away from the screen."} {timer.cycles > 0 ? `${timer.cycles} focus block${timer.cycles === 1 ? "" : "s"} completed.` : ""}</p>
          <div className="mission-timer-controls">
            <button className="button button-primary" onClick={() => { try { audioRef.current ??= new AudioContext(); } catch { /* beep stays optional */ } setTimer(t => ({ ...t, running: !t.running })); }}>{timer.running ? "Pause" : timer.remaining === FOCUS_SECONDS || timer.remaining === BREAK_SECONDS ? "Start" : "Resume"}</button>
            <button className="button button-ghost" onClick={() => setTimer({ remaining: timer.mode === "focus" ? FOCUS_SECONDS : BREAK_SECONDS, running: false, mode: timer.mode, cycles: timer.cycles })}>Reset</button>
          </div>
        </section>
        <section className="mission-panel mission-assistant-card"><Sparkles size={24} /><p className="mission-eyebrow">YOUR THINKING PARTNER</p><h2>Bring Jarvis<br />into the work.</h2><p>Break down a goal, explore a source, or create tasks with the configured assistant.</p><Link href="/jarvis">Open Jarvis <ArrowUpRight size={17} /></Link></section>
        <section className="mission-panel"><h2>{view === "review" ? "Evidence & reflection" : "Working notes"}</h2><label className="mission-muted" htmlFor="work-notes">Decisions, blockers, links, and observations</label><textarea id="work-notes" rows={7} value={plan.notes} onChange={e => setPlan({ ...plan, notes: e.target.value })} placeholder="Capture the context you want to keep…" /><small>Saved locally as you type</small></section>
        <section className="mission-panel"><h2>Execution surfaces</h2><Link className="mission-route" href="/computer-use">Computer Use <ArrowUpRight size={16} /></Link><Link className="mission-route" href="/remote">Device sessions <ArrowUpRight size={16} /></Link><Link className="mission-route" href="/">Daily Brief <ArrowUpRight size={16} /></Link></section>
      </aside>
    </div>}
  </main>;
}
