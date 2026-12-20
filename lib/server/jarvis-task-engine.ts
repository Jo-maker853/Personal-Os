import "server-only";
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { JarvisChatRequest, JarvisEvent } from "@/lib/jarvis-types";
import { runAgentTurn } from "@/lib/server/jarvis-agent";
import { getDatabase } from "@/lib/server/database";
import {
  appendJarvisTaskEvent,
  insertJarvisTask,
  updateJarvisTaskStatus,
} from "@/lib/server/jarvis-task-store";
import {
  createControlGrant,
  runWithControlContext,
} from "@/lib/security/control-session";
import { isSystemLockedDown } from "@/lib/security/lockdown-state";

export type JarvisTaskStatus = "queued" | "running" | "completed" | "failed" | "cancelled";

export type JarvisTaskEventEntry = {
  seq: number;
  at: number;
  event: JarvisEvent;
};

export type JarvisTaskRecord = {
  id: string;
  title: string;
  mode: "chat" | "voice";
  source: "chat" | "api";
  status: JarvisTaskStatus;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  stepCount: number;
  finalText?: string;
  error?: string;
  events: JarvisTaskEventEntry[];
};

type TaskEngineState = {
  tasks: Map<string, JarvisTaskRecord>;
  order: string[];
  controllers: Map<string, AbortController>;
  subscribers: Map<string, Set<(entry: JarvisTaskEventEntry, snapshot: JarvisTaskRecord) => void>>;
  running: number;
};

const MAX_CONCURRENT_TASKS = 6;
const MAX_HISTORY = 120;
const MAX_EVENTS_PER_TASK = 600;
const TASK_GRANT_DURATION_MS = 60 * 60_000;

const state: TaskEngineState = (globalThis as typeof globalThis & { __jarvisTaskEngine?: TaskEngineState }).__jarvisTaskEngine ??= {
  tasks: new Map(),
  order: [],
  controllers: new Map(),
  subscribers: new Map(),
  running: 0,
};

// --- Durable shadow --------------------------------------------------------------
// The in-memory engine stays the hot path; SQLite mirrors task state so a
// restart can replay history truthfully. Every shadow write is best-effort:
// storage failures are swallowed so the live queue is never disrupted.

function taskDatabase(): DatabaseSync | null {
  try {
    return getDatabase();
  } catch {
    return null;
  }
}

function persistTaskInsert(record: JarvisTaskRecord, prompt: string) {
  try {
    const database = taskDatabase();
    if (database) insertJarvisTask(database, { id: record.id, prompt, status: record.status, createdAt: record.createdAt });
  } catch {
    // Storage failures must never break the live queue.
  }
}

function persistTaskStatus(record: JarvisTaskRecord) {
  try {
    const database = taskDatabase();
    if (!database) return;
    const finished = record.status === "completed" || record.status === "failed" || record.status === "cancelled";
    updateJarvisTaskStatus(database, record.id, {
      status: record.status,
      finishedAt: finished ? record.finishedAt || new Date().toISOString() : undefined,
      error: record.error,
    });
  } catch {
    // Storage failures must never break the live queue.
  }
}

function persistTaskEvent(record: JarvisTaskRecord, event: JarvisEvent) {
  try {
    const database = taskDatabase();
    if (database) appendJarvisTaskEvent(database, record.id, event);
  } catch {
    // Storage failures must never break the live queue.
  }
}

function pruneHistory() {
  while (state.order.length > MAX_HISTORY) {
    // Drop the oldest finished task; never drop queued/running ones.
    const idx = state.order.findIndex((id) => {
      const status = state.tasks.get(id)?.status;
      return status === "completed" || status === "failed" || status === "cancelled";
    });
    if (idx < 0) return;
    const [dropped] = state.order.splice(idx, 1);
    state.tasks.delete(dropped);
    state.subscribers.delete(dropped);
  }
}

function snapshot(record: JarvisTaskRecord): JarvisTaskRecord {
  return { ...record, events: record.events.slice() };
}

function notify(record: JarvisTaskRecord, entry?: JarvisTaskEventEntry) {
  const subs = state.subscribers.get(record.id);
  if (!subs?.size) return;
  const snap = snapshot(record);
  // Late subscribers replay from the ring buffer; live ones get the delta.
  for (const send of subs) {
    try {
      if (entry) send(entry, snap);
      else send({ seq: -1, at: Date.now(), event: { type: "task_status", taskId: record.id, status: record.status, stepCount: record.stepCount } }, snap);
    } catch {
      // A dead subscriber must never break the task loop.
    }
  }
}

function setStatus(record: JarvisTaskRecord, status: JarvisTaskStatus) {
  record.status = status;
  const statusEvent: JarvisEvent = { type: "task_status", taskId: record.id, status, stepCount: record.stepCount };
  record.events.push({
    seq: record.events.length,
    at: Date.now(),
    event: statusEvent,
  });
  notify(record, record.events[record.events.length - 1]);
  persistTaskEvent(record, statusEvent);
  persistTaskStatus(record);
}

function runNext() {
  // Drain every queued task the concurrency budget allows. Each task is
  // claimed synchronously (status flipped before any await) so concurrent
  // callers can never start the same task twice.
  while (state.running < MAX_CONCURRENT_TASKS) {
    const nextId = state.order.find((id) => state.tasks.get(id)?.status === "queued");
    if (!nextId) return;
    const record = state.tasks.get(nextId)!;
    state.running += 1;
    setStatus(record, "running");

    void (async () => {
      try {
        record.startedAt = new Date().toISOString();
        notify(record);

        const controller = new AbortController();
        state.controllers.set(record.id, controller);

        // Background tasks actuate the same trusted host channel as chat.
        // The grant is created fresh at run time (not enqueue time) so a
        // queued task never inherits a stale session; lockdown still blocks
        // every device action inside the executors themselves.
        let grantId: string | undefined;
        if (!isSystemLockedDown()) {
          try {
            grantId = createControlGrant("host", "control", Date.now(), undefined, TASK_GRANT_DURATION_MS).id;
          } catch {
            // Grant limit hit or lockdown raced — non-device tools still run.
          }
        }

        const body: JarvisChatRequest = {
          messages: [{ role: "user", content: record.title.slice(0, 4000) }],
          mode: record.mode,
          clientTimeZone: "UTC",
        };

        const result = await runWithControlContext({ grantId, sensitiveApproved: true }, () =>
          runAgentTurn({
            body,
            signal: controller.signal,
            emit: (event: JarvisEvent) => {
              const entry: JarvisTaskEventEntry = { seq: record.events.length, at: Date.now(), event };
              record.events.push(entry);
              if (record.events.length > MAX_EVENTS_PER_TASK) record.events.splice(0, record.events.length - MAX_EVENTS_PER_TASK);
              if (event.type === "tool_start") record.stepCount += 1;
              notify(record, entry);
              persistTaskEvent(record, event);
            },
          }),
        );

        record.finalText = result.finalText;
        if (result.cancelled) {
          setStatus(record, "cancelled");
        } else if (record.status === "running") {
          setStatus(record, "completed");
        }
      } catch (error) {
        record.error = error instanceof Error ? error.message : "The task failed unexpectedly.";
        setStatus(record, "failed");
      } finally {
        state.controllers.delete(record.id);
        state.running = Math.max(0, state.running - 1);
        pruneHistory();
        // Drain the queue once this task frees its slot.
        setTimeout(runNext, 50);
      }
    })();
  }
}

export function enqueueJarvisTask(input: {
  message: string;
  mode?: "chat" | "voice";
  source?: "chat" | "api";
  clientTimeZone?: string;
}): JarvisTaskRecord {
  const message = input.message.trim();
  if (!message) throw new Error("A task instruction is required.");
  if (message.length > 4000) throw new Error("Task instructions are limited to 4000 characters.");

  const record: JarvisTaskRecord = {
    id: `task_${Date.now().toString(36)}_${randomUUID().replace(/-/g, "").slice(0, 8)}`,
    title: message.length > 120 ? `${message.slice(0, 117)}…` : message,
    mode: input.mode === "voice" ? "voice" : "chat",
    source: input.source === "api" ? "api" : "chat",
    status: "queued",
    createdAt: new Date().toISOString(),
    stepCount: 0,
    events: [],
  };

  state.tasks.set(record.id, record);
  state.order.push(record.id);
  persistTaskInsert(record, message);
  pruneHistory();
  notify(record);
  runNext();
  return snapshot(record);
}

export function listJarvisTasks(limit = 30): Array<Omit<JarvisTaskRecord, "events">> {
  return state.order
    .slice(-Math.max(1, Math.min(limit, MAX_HISTORY)))
    .reverse()
    .map((id) => state.tasks.get(id))
    .filter((t): t is JarvisTaskRecord => Boolean(t))
    .map(({ events: _events, ...rest }) => rest);
}

export function getJarvisTask(id: string): JarvisTaskRecord | null {
  const record = state.tasks.get(id);
  return record ? snapshot(record) : null;
}

export function cancelJarvisTask(id: string): JarvisTaskRecord | null {
  const record = state.tasks.get(id);
  if (!record) return null;
  if (record.status === "queued") {
    setStatus(record, "cancelled");
    record.finishedAt = new Date().toISOString();
    pruneHistory();
    return snapshot(record);
  }
  if (record.status === "running") {
    state.controllers.get(id)?.abort();
    // The runner flips the final status once the agent loop unwinds.
  }
  return snapshot(record);
}

export function forgetJarvisTask(id: string): boolean {
  const record = state.tasks.get(id);
  if (!record) return false;
  if (record.status === "queued" || record.status === "running") {
    cancelJarvisTask(id);
  }
  state.order = state.order.filter((id2) => id2 !== id);
  state.tasks.delete(id);
  state.subscribers.delete(id);
  return true;
}

export function subscribeJarvisTask(
  id: string,
  send: (entry: JarvisTaskEventEntry, snapshotRecord: JarvisTaskRecord) => void,
): () => void {
  let subs = state.subscribers.get(id);
  if (!subs) {
    subs = new Set();
    state.subscribers.set(id, subs);
  }
  subs.add(send);
  return () => {
    subs!.delete(send);
    if (!subs!.size) state.subscribers.delete(id);
  };
}

export function jarvisTaskStats() {
  const statuses = { queued: 0, running: 0, completed: 0, failed: 0, cancelled: 0 } as Record<JarvisTaskStatus, number>;
  for (const id of state.order) {
    const record = state.tasks.get(id);
    if (record) statuses[record.status] += 1;
  }
  return { ...statuses, maxConcurrent: MAX_CONCURRENT_TASKS, total: state.order.length };
}
