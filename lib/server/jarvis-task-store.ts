import "server-only";

import type { DatabaseSync } from "node:sqlite";
import type { JarvisEvent } from "@/lib/jarvis-types";

// ---------------------------------------------------------------------------
// Jarvis task store — durable shadow of the in-memory background task engine.
// The engine stays the hot path; this store exists for crash recovery and
// post-restart SSE replay. Writes are best-effort and always wrapped by the
// engine so storage failures never break the live queue.
// ---------------------------------------------------------------------------

export type JarvisTaskDurableStatus = "queued" | "running" | "completed" | "failed" | "cancelled";

export type JarvisTaskDurableEvent = {
  seq: number;
  at: number;
  event: JarvisEvent;
};

type TaskRow = {
  id: string;
  prompt: string;
  status: string;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
  error: string | null;
};

type EventSqlRow = {
  task_id: string;
  seq: number;
  at: number;
  event_json: string;
};

const MAX_EVENTS_PER_TASK = 600;

export function initializeJarvisTaskStore(database: DatabaseSync) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS jarvis_tasks (
      id TEXT PRIMARY KEY,
      prompt TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      finished_at TEXT,
      error TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_jarvis_tasks_status ON jarvis_tasks(status);
    CREATE INDEX IF NOT EXISTS idx_jarvis_tasks_created ON jarvis_tasks(created_at DESC);

    CREATE TABLE IF NOT EXISTS jarvis_task_events (
      task_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      at INTEGER NOT NULL,
      event_json TEXT NOT NULL,
      PRIMARY KEY (task_id, seq)
    );
  `);
  return database;
}

export function insertJarvisTask(
  database: DatabaseSync,
  task: { id: string; prompt: string; status: JarvisTaskDurableStatus; createdAt: string },
) {
  database.prepare(`
    INSERT INTO jarvis_tasks (id, prompt, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(task.id, task.prompt, task.status, task.createdAt, task.createdAt);
}

export function updateJarvisTaskStatus(
  database: DatabaseSync,
  id: string,
  patch: { status: JarvisTaskDurableStatus; finishedAt?: string; error?: string },
) {
  database.prepare(`
    UPDATE jarvis_tasks
    SET status = ?, updated_at = ?, finished_at = ?, error = ?
    WHERE id = ?
  `).run(patch.status, new Date().toISOString(), patch.finishedAt || null, patch.error || null, id);
}

export function appendJarvisTaskEvent(database: DatabaseSync, taskId: string, event: JarvisEvent): JarvisTaskDurableEvent {
  const row = database.prepare("SELECT MAX(seq) AS max_seq FROM jarvis_task_events WHERE task_id = ?").get(taskId) as { max_seq: number | null };
  const seq = (row.max_seq ?? -1) + 1;
  const at = Date.now();
  database.prepare(
    "INSERT INTO jarvis_task_events (task_id, seq, at, event_json) VALUES (?, ?, ?, ?)",
  ).run(taskId, seq, at, JSON.stringify(event));
  // Ring buffer: keep the event log bounded per task.
  database.prepare(
    "DELETE FROM jarvis_task_events WHERE task_id = ? AND seq <= ?",
  ).run(taskId, seq - MAX_EVENTS_PER_TASK);
  return { seq, at, event };
}

export function listJarvisTaskEvents(database: DatabaseSync, taskId: string, sinceSeq = -1, limit = MAX_EVENTS_PER_TASK): JarvisTaskDurableEvent[] {
  const rows = database.prepare(
    "SELECT * FROM jarvis_task_events WHERE task_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?",
  ).all(taskId, sinceSeq, Math.max(1, Math.min(limit, MAX_EVENTS_PER_TASK))) as EventSqlRow[];
  return rows.map((row) => {
    let event: JarvisEvent;
    try {
      event = JSON.parse(row.event_json) as JarvisEvent;
    } catch {
      event = { type: "error", code: "EVENT_CORRUPT", message: "A stored task event was unreadable.", retryable: false };
    }
    return { seq: row.seq, at: row.at, event };
  });
}

export function getJarvisTaskRow(database: DatabaseSync, id: string): { id: string; prompt: string; status: JarvisTaskDurableStatus; createdAt: string; finishedAt?: string; error?: string } | null {
  const row = database.prepare("SELECT * FROM jarvis_tasks WHERE id = ?").get(id) as TaskRow | undefined;
  if (!row) return null;
  return {
    id: row.id,
    prompt: row.prompt,
    status: row.status as JarvisTaskDurableStatus,
    createdAt: row.created_at,
    finishedAt: row.finished_at || undefined,
    error: row.error || undefined,
  };
}

/**
 * Mark tasks orphaned by a server restart as failed so history stays truthful.
 * Queued work was never started; running work died mid-flight and cannot be
 * resumed in-memory. Returns the number of flipped rows.
 */
export function ensureJarvisTaskBootRecovery(database: DatabaseSync): number {
  const now = new Date().toISOString();
  const result = database.prepare(`
    UPDATE jarvis_tasks
    SET status = 'failed', updated_at = ?, finished_at = ?, error = 'server_restart'
    WHERE status IN ('queued', 'running')
  `).run(now, now);
  return Number(result.changes);
}
