import "server-only";

import type { DatabaseSync } from "node:sqlite";
import type { ReverseTask } from "@/lib/reverse-engineering-types";

const MAX_LIST_LIMIT = 100;

export function initializeReverseEngineeringStore(database: DatabaseSync): DatabaseSync {
  database.exec(`
    CREATE TABLE IF NOT EXISTS reverse_engineering_tasks (
      id TEXT PRIMARY KEY,
      path TEXT NOT NULL,
      file_name TEXT NOT NULL,
      format TEXT NOT NULL,
      format_label TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      entropy REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'completed',
      summary TEXT NOT NULL DEFAULT '',
      records TEXT NOT NULL DEFAULT '[]',
      findings TEXT NOT NULL DEFAULT '[]',
      unknowns TEXT NOT NULL DEFAULT '[]',
      duration_ms INTEGER NOT NULL DEFAULT 0,
      error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_reverse_tasks_created ON reverse_engineering_tasks(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_reverse_tasks_sha256 ON reverse_engineering_tasks(sha256);
  `);
  return database;
}

export function createReverseTask(database: DatabaseSync, task: ReverseTask): ReverseTask {
  database
    .prepare(
      `INSERT INTO reverse_engineering_tasks (
        id, path, file_name, format, format_label, size_bytes, sha256, entropy,
        status, summary, records, findings, unknowns, duration_ms, error, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      task.id,
      task.path,
      task.fileName,
      task.format,
      task.formatLabel,
      task.sizeBytes,
      task.sha256,
      task.entropy,
      task.status,
      task.summary,
      JSON.stringify(task.records),
      JSON.stringify(task.findings),
      JSON.stringify(task.unknowns),
      task.durationMs,
      task.error ?? null,
      task.createdAt,
      task.updatedAt,
    );
  return task;
}

function rowToTask(row: Record<string, unknown>): ReverseTask {
  return {
    id: String(row.id),
    path: String(row.path),
    fileName: String(row.file_name),
    format: String(row.format) as ReverseTask["format"],
    formatLabel: String(row.format_label),
    sizeBytes: Number(row.size_bytes),
    sha256: String(row.sha256),
    entropy: Number(row.entropy),
    status: String(row.status) as ReverseTask["status"],
    summary: String(row.summary ?? ""),
    records: safeParse(row.records, "records"),
    findings: safeParse(row.findings, "findings"),
    unknowns: safeParse(row.unknowns, "unknowns"),
    durationMs: Number(row.duration_ms ?? 0),
    error: typeof row.error === "string" ? row.error : undefined,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function safeParse<T>(value: unknown, field: string): T[] {
  try {
    const parsed = JSON.parse(String(value ?? "[]")) as T[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    console.warn(`reverse-engineering store: corrupted ${field} JSON ignored`);
    return [];
  }
}

export function listReverseTasks(database: DatabaseSync, limit = 20): ReverseTask[] {
  const bounded = Number.isFinite(limit) ? Math.max(1, Math.min(limit, MAX_LIST_LIMIT)) : 20;
  const rows = database
    .prepare("SELECT * FROM reverse_engineering_tasks ORDER BY created_at DESC LIMIT ?")
    .all(bounded) as unknown as Array<Record<string, unknown>>;
  return rows.map(rowToTask);
}

export function getReverseTask(database: DatabaseSync, id: string): ReverseTask | null {
  const row = database
    .prepare("SELECT * FROM reverse_engineering_tasks WHERE id = ?")
    .get(id) as unknown as Record<string, unknown> | undefined;
  return row ? rowToTask(row) : null;
}

export function deleteReverseTask(database: DatabaseSync, id: string): boolean {
  const result = database
    .prepare("DELETE FROM reverse_engineering_tasks WHERE id = ?")
    .run(id);
  return Number(result.changes) > 0;
}
