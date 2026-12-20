import "server-only";

import type { DatabaseSync } from "node:sqlite";
import type { JarvisEvent } from "@/lib/jarvis-types";
import type { ToolResult } from "@/lib/jarvis-types";
import {
  mirrorMissionCreated,
  mirrorMissionStatus,
  mirrorToolCallFinished,
  mirrorToolCallStarted,
} from "@/lib/server/governance-mirror";

// ---------------------------------------------------------------------------
// Deep Work store — durable checkpointing for long-running autonomous missions.
// Missions survive server restarts; the engine auto-resumes interrupted ones.
// ---------------------------------------------------------------------------

export type DeepWorkAgent = "researcher" | "journalist" | "engineer" | "operator" | "analyst" | "synthesist";

export type DeepWorkMissionStatus =
  | "planning"
  | "queued"
  | "running"
  | "paused"
  | "awaiting_input"
  | "completed"
  | "failed"
  | "cancelled";

export type DeepWorkStageStatus = "pending" | "running" | "completed" | "failed" | "skipped";

export type DeepWorkMission = {
  id: string;
  objective: string;
  title: string;
  missionType: string;
  source: "chat" | "voice" | "work" | "tool";
  status: DeepWorkMissionStatus;
  statusNote?: string;
  operatorAnswer?: string;
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  finishedAt?: string;
  budgetMinutes: number;
  desktopControl: boolean;
  elapsedMs: number;
  activeSince?: string;
};

export type DeepWorkStage = {
  id: string;
  missionId: string;
  idx: number;
  agent: DeepWorkAgent;
  title: string;
  instruction: string;
  acceptance: string;
  /** Independent stage the planner marked safe to run alongside its neighbours. */
  parallel?: boolean;
  status: DeepWorkStageStatus;
  output?: string;
  artifact?: string;
  note?: string;
  attempts: number;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  durationMs?: number;
};

export type DeepWorkEventRow = {
  seq: number;
  missionId: string;
  stageId?: string;
  at: number;
  event: JarvisEvent;
};

export type DeepWorkToolCall = {
  id: string; missionId: string; stageId: string; tool: string;
  arguments: Record<string, unknown>; status: "started" | "completed" | "failed";
  result?: ToolResult;
};

export function listDeepWorkToolCalls(database: DatabaseSync, stageId: string): DeepWorkToolCall[] {
  const rows = database.prepare("SELECT * FROM deep_work_tool_calls WHERE stage_id = ? ORDER BY created_at, rowid").all(stageId) as {
    id: string; mission_id: string; stage_id: string; tool: string; arguments: string;
    status: DeepWorkToolCall["status"]; result: string | null;
  }[];
  return rows.map(row => ({ id: row.id, missionId: row.mission_id, stageId: row.stage_id, tool: row.tool,
    arguments: JSON.parse(row.arguments), status: row.status, result: row.result ? JSON.parse(row.result) : undefined }));
}

export function startDeepWorkToolCall(database: DatabaseSync, call: Omit<DeepWorkToolCall, "status" | "result">) {
  database.prepare("INSERT INTO deep_work_tool_calls (id, mission_id, stage_id, tool, arguments, status, created_at) VALUES (?, ?, ?, ?, ?, 'started', ?)")
    .run(call.id, call.missionId, call.stageId, call.tool, JSON.stringify(call.arguments), new Date().toISOString());
  // Governance evidence mirror — digests only, best-effort, never throws.
  mirrorToolCallStarted({ id: call.id, missionId: call.missionId, tool: call.tool, arguments: call.arguments });
}

export function finishDeepWorkToolCall(database: DatabaseSync, id: string, result: ToolResult) {
  // Preserve success/error and useful evidence without storing image/base64 blobs.
  const compact = JSON.stringify(result, (key, value) => {
    if (/^(image_url|base64|screenshotBase64|screenshot)$/i.test(key)) return "[image omitted]";
    return typeof value === "string" ? value.slice(0, 2400) : value;
  });
  const row = database.prepare("SELECT mission_id, tool FROM deep_work_tool_calls WHERE id = ?").get(id) as
    | { mission_id: string; tool: string }
    | undefined;
  database.prepare("UPDATE deep_work_tool_calls SET status = ?, result = ?, finished_at = ? WHERE id = ?")
    .run(result.ok ? "completed" : "failed", compact, new Date().toISOString(), id);
  if (row) {
    mirrorToolCallFinished({ id, missionId: row.mission_id, tool: row.tool, ok: result.ok === true, compactResult: compact, error: typeof result.error === "string" ? result.error : undefined });
  }
}

type MissionRow = {
  id: string;
  objective: string;
  title: string;
  mission_type: string;
  source: string;
  status: string;
  status_note: string | null;
  operator_answer: string | null;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  finished_at: string | null;
  budget_minutes: number;
  desktop_control: number;
  elapsed_ms: number;
  active_since: string | null;
};

type StageRow = {
  id: string;
  mission_id: string;
  idx: number;
  agent: string;
  title: string;
  instruction: string;
  acceptance: string;
  parallel: number;
  status: string;
  output: string | null;
  artifact: string | null;
  note: string | null;
  attempts: number;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  duration_ms: number | null;
};

type EventSqlRow = {
  seq: number;
  mission_id: string;
  stage_id: string | null;
  at: number;
  event: string;
};

export function initializeDeepWorkStore(database: DatabaseSync) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS deep_work_missions (
      id TEXT PRIMARY KEY,
      objective TEXT NOT NULL,
      title TEXT NOT NULL,
      mission_type TEXT NOT NULL DEFAULT 'auto',
      source TEXT NOT NULL DEFAULT 'chat',
      status TEXT NOT NULL DEFAULT 'planning',
      status_note TEXT,
      operator_answer TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      started_at TEXT,
      finished_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_deep_work_missions_status ON deep_work_missions(status);
    CREATE INDEX IF NOT EXISTS idx_deep_work_missions_created ON deep_work_missions(created_at DESC);

    CREATE TABLE IF NOT EXISTS deep_work_stages (
      id TEXT PRIMARY KEY,
      mission_id TEXT NOT NULL,
      idx INTEGER NOT NULL,
      agent TEXT NOT NULL,
      title TEXT NOT NULL,
      instruction TEXT NOT NULL,
      acceptance TEXT NOT NULL DEFAULT '',
      parallel INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending',
      output TEXT,
      artifact TEXT,
      note TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      started_at TEXT,
      finished_at TEXT,
      duration_ms INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_deep_work_stages_mission ON deep_work_stages(mission_id, idx);

    CREATE TABLE IF NOT EXISTS deep_work_events (
      mission_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      stage_id TEXT,
      at INTEGER NOT NULL,
      event TEXT NOT NULL,
      PRIMARY KEY (mission_id, seq)
    );
  `);
  // Additive migration preserves missions created by earlier versions.
  const columns = database.prepare("PRAGMA table_info(deep_work_missions)").all() as { name: string }[];
  if (!columns.some(c => c.name === "budget_minutes")) database.exec("ALTER TABLE deep_work_missions ADD COLUMN budget_minutes INTEGER NOT NULL DEFAULT 240");
  if (!columns.some(c => c.name === "desktop_control")) database.exec("ALTER TABLE deep_work_missions ADD COLUMN desktop_control INTEGER NOT NULL DEFAULT 0");
  if (!columns.some(c => c.name === "elapsed_ms")) database.exec("ALTER TABLE deep_work_missions ADD COLUMN elapsed_ms INTEGER NOT NULL DEFAULT 0");
  if (!columns.some(c => c.name === "active_since")) database.exec("ALTER TABLE deep_work_missions ADD COLUMN active_since TEXT");
  const stageColumns = database.prepare("PRAGMA table_info(deep_work_stages)").all() as { name: string }[];
  if (!stageColumns.some(c => c.name === "parallel")) database.exec("ALTER TABLE deep_work_stages ADD COLUMN parallel INTEGER NOT NULL DEFAULT 0");
  database.exec(`CREATE TABLE IF NOT EXISTS deep_work_tool_calls (
    id TEXT PRIMARY KEY, mission_id TEXT NOT NULL, stage_id TEXT NOT NULL,
    tool TEXT NOT NULL, arguments TEXT NOT NULL, status TEXT NOT NULL,
    result TEXT, created_at TEXT NOT NULL, finished_at TEXT
  ); CREATE INDEX IF NOT EXISTS idx_deep_work_calls_stage ON deep_work_tool_calls(stage_id, created_at)`);
  return database;
}

function rowToMission(row: MissionRow): DeepWorkMission {
  return {
    id: row.id,
    objective: row.objective,
    title: row.title,
    missionType: row.mission_type,
    source: row.source as DeepWorkMission["source"],
    status: row.status as DeepWorkMissionStatus,
    statusNote: row.status_note || undefined,
    operatorAnswer: row.operator_answer || undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    startedAt: row.started_at || undefined,
    finishedAt: row.finished_at || undefined,
    budgetMinutes: row.budget_minutes,
    desktopControl: Boolean(row.desktop_control),
    elapsedMs: row.elapsed_ms,
    activeSince: row.active_since || undefined,
  };
}

function rowToStage(row: StageRow): DeepWorkStage {
  return {
    id: row.id,
    missionId: row.mission_id,
    idx: row.idx,
    agent: row.agent as DeepWorkAgent,
    title: row.title,
    instruction: row.instruction,
    acceptance: row.acceptance,
    parallel: Boolean(row.parallel),
    status: row.status as DeepWorkStageStatus,
    output: row.output || undefined,
    artifact: row.artifact || undefined,
    note: row.note || undefined,
    attempts: row.attempts,
    createdAt: row.created_at,
    startedAt: row.started_at || undefined,
    finishedAt: row.finished_at || undefined,
    durationMs: row.duration_ms || undefined,
  };
}

export function createDeepWorkMission(
  database: DatabaseSync,
  mission: Pick<DeepWorkMission, "id" | "objective" | "title" | "missionType" | "source" | "status"> & { statusNote?: string; budgetMinutes?: number; desktopControl?: boolean },
): DeepWorkMission {
  const now = new Date().toISOString();
  database.prepare(`
    INSERT INTO deep_work_missions (id, objective, title, mission_type, source, status, status_note, created_at, updated_at, budget_minutes, desktop_control)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(mission.id, mission.objective, mission.title, mission.missionType, mission.source, mission.status, mission.statusNote || null, now, now, mission.budgetMinutes ?? 240, mission.desktopControl ? 1 : 0);
  mirrorMissionCreated({ id: mission.id, title: mission.title, budgetMinutes: mission.budgetMinutes });
  return {
    ...mission,
    statusNote: mission.statusNote,
    createdAt: now,
    updatedAt: now,
    budgetMinutes: mission.budgetMinutes ?? 240,
    desktopControl: mission.desktopControl ?? false,
    elapsedMs: 0,
  };
}

export function updateDeepWorkMission(
  database: DatabaseSync,
  id: string,
  patch: Partial<Pick<DeepWorkMission, "title" | "missionType" | "status" | "statusNote" | "operatorAnswer" | "startedAt" | "finishedAt" | "desktopControl" | "elapsedMs" | "activeSince">>,
) {
  const current = getDeepWorkMission(database, id);
  if (!current) return null;
  const next: DeepWorkMission = {
    ...current,
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  database.prepare(`
    UPDATE deep_work_missions
    SET title = ?, mission_type = ?, status = ?, status_note = ?, operator_answer = ?, started_at = ?, finished_at = ?, updated_at = ?, desktop_control = ?, elapsed_ms = ?, active_since = ?
    WHERE id = ?
  `).run(
    next.title,
    next.missionType,
    next.status,
    next.statusNote || null,
    next.operatorAnswer || null,
    next.startedAt || null,
    next.finishedAt || null,
    next.updatedAt,
    next.desktopControl ? 1 : 0,
    next.elapsedMs,
    next.activeSince || null,
    id,
  );
  mirrorMissionStatus({ id, title: next.title, status: next.status, elapsedMs: next.elapsedMs });
  return next;
}

export function getDeepWorkMission(database: DatabaseSync, id: string): DeepWorkMission | null {
  const row = database.prepare("SELECT * FROM deep_work_missions WHERE id = ?").get(id) as MissionRow | undefined;
  return row ? rowToMission(row) : null;
}

export function listDeepWorkMissions(database: DatabaseSync, limit = 30): DeepWorkMission[] {
  const rows = database.prepare(
    "SELECT * FROM deep_work_missions ORDER BY created_at DESC LIMIT ?",
  ).all(Math.max(1, Math.min(limit, 100))) as MissionRow[];
  return rows.map(rowToMission);
}

export function findDeepWorkMissionsByStatus(database: DatabaseSync, statuses: DeepWorkMissionStatus[]): DeepWorkMission[] {
  if (!statuses.length) return [];
  const placeholders = statuses.map(() => "?").join(", ");
  const rows = database.prepare(
    `SELECT * FROM deep_work_missions WHERE status IN (${placeholders}) ORDER BY created_at ASC`,
  ).all(...statuses) as MissionRow[];
  return rows.map(rowToMission);
}

export function insertDeepWorkStages(database: DatabaseSync, stages: Array<Omit<DeepWorkStage, "attempts" | "createdAt" | "status"> & { status?: DeepWorkStageStatus }>): DeepWorkStage[] {
  const now = new Date().toISOString();
  const inserted: DeepWorkStage[] = [];
  for (const stage of stages) {
    const row: DeepWorkStage = {
      ...stage,
      status: stage.status || "pending",
      attempts: 0,
      createdAt: now,
    };
    database.prepare(`
      INSERT INTO deep_work_stages (id, mission_id, idx, agent, title, instruction, acceptance, parallel, status, attempts, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(row.id, row.missionId, row.idx, row.agent, row.title, row.instruction, row.acceptance, row.parallel ? 1 : 0, row.status, row.attempts, row.createdAt);
    inserted.push(row);
  }
  return inserted;
}

export function updateDeepWorkStage(database: DatabaseSync, id: string, patch: Partial<Pick<DeepWorkStage, "status" | "output" | "artifact" | "note" | "attempts" | "startedAt" | "finishedAt" | "durationMs">>) {
  const current = database.prepare("SELECT * FROM deep_work_stages WHERE id = ?").get(id) as StageRow | undefined;
  if (!current) return null;
  const next = { ...rowToStage(current), ...patch };
  database.prepare(`
    UPDATE deep_work_stages
    SET status = ?, output = ?, artifact = ?, note = ?, attempts = ?, started_at = ?, finished_at = ?, duration_ms = ?
    WHERE id = ?
  `).run(
    next.status,
    next.output || null,
    next.artifact || null,
    next.note || null,
    next.attempts,
    next.startedAt || null,
    next.finishedAt || null,
    next.durationMs || null,
    id,
  );
  return next;
}

export function listDeepWorkStages(database: DatabaseSync, missionId: string): DeepWorkStage[] {
  const rows = database.prepare(
    "SELECT * FROM deep_work_stages WHERE mission_id = ? ORDER BY idx ASC",
  ).all(missionId) as StageRow[];
  return rows.map(rowToStage);
}

export function deleteDeepWorkStages(database: DatabaseSync, missionId: string) {
  database.prepare("DELETE FROM deep_work_stages WHERE mission_id = ?").run(missionId);
}

const MAX_EVENTS_PER_MISSION = 600;

export function appendDeepWorkEvent(database: DatabaseSync, missionId: string, stageId: string | undefined, event: JarvisEvent): DeepWorkEventRow {
  const row = database.prepare("SELECT MAX(seq) AS max_seq FROM deep_work_events WHERE mission_id = ?").get(missionId) as { max_seq: number | null };
  const seq = (row.max_seq ?? -1) + 1;
  const at = Date.now();
  database.prepare(
    "INSERT INTO deep_work_events (mission_id, seq, stage_id, at, event) VALUES (?, ?, ?, ?, ?)",
  ).run(missionId, seq, stageId || null, at, JSON.stringify(event));
  // Ring buffer: keep the event log bounded per mission.
  database.prepare(
    "DELETE FROM deep_work_events WHERE mission_id = ? AND seq <= ?",
  ).run(missionId, seq - MAX_EVENTS_PER_MISSION);
  return { seq, missionId, stageId, at, event };
}

export function listDeepWorkEvents(database: DatabaseSync, missionId: string, sinceSeq = -1, limit = 400): DeepWorkEventRow[] {
  const rows = database.prepare(
    "SELECT * FROM deep_work_events WHERE mission_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?",
  ).all(missionId, sinceSeq, Math.max(1, Math.min(limit, 600))) as EventSqlRow[];
  return rows.map((row) => {
    let event: JarvisEvent;
    try {
      event = JSON.parse(row.event) as JarvisEvent;
    } catch {
      event = { type: "error", code: "EVENT_CORRUPT", message: "A stored mission event was unreadable.", retryable: false };
    }
    return { seq: row.seq, missionId: row.mission_id, stageId: row.stage_id || undefined, at: row.at, event };
  });
}
