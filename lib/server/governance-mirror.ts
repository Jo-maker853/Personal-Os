/**
 * Governance evidence mirror — the bridge between the app's Deep Work engine
 * and the event-sourced runtime under src/runtime/.
 *
 * Every Deep Work mission becomes a governed runtime Job (job_dwm_<missionId>)
 * in the runtime's append-only ledger, with per-tool-call StepProposed →
 * StepActionExecuting → StepCompleted/StepFailed events, lease-fenced commits
 * (monotonic fence tokens, renewed on every write), and checksummed snapshots.
 *
 * PRIVACY RULE: the governance ledger stores digests only — a canonical
 * SHA-256 of tool arguments and of the compact tool result. Raw arguments and
 * results stay in the app's own SQLite stores; they must never appear here.
 *
 * FAILURE RULE: the mirror is best-effort evidence. Every entry point swallows
 * its own failures (logging once) so a runtime problem can never affect a
 * live mission. The single writer is this process, so fencing protects against
 * stale writes after a restart, not against concurrent writers.
 */

import "server-only";

import { createHash } from "node:crypto";
import { join } from "node:path";
import { dataDirectory } from "@/lib/server/settings";
import { RuntimeDatabase } from "@/src/runtime/db";
import { ConcurrencyException, JobAggregate } from "@/src/runtime/core/aggregate";
import { LeaseManager } from "@/src/runtime/core/lease-manager";
import type { ActionStep, ActionReversibility } from "@/src/runtime/core/types";

const WORKER_ID = "deep-work-mirror";
const LEASE_DURATION_MS = 60_000;

type MirrorState = {
  db: RuntimeDatabase;
  leases: LeaseManager;
  fences: Map<string, number>;
  aggregates: Map<string, JobAggregate>;
};

type MissionSeed = { title: string; budgetMinutes?: number };

const globalMirror = globalThis as typeof globalThis & {
  __agenticGovernanceMirror?: { state?: MirrorState; broken: boolean };
};
const mirrorBox = (globalMirror.__agenticGovernanceMirror ??= { broken: false });

/** Tools whose effect changes real world state and cannot be undone. */
const IRREVERSIBLE_TOOLS: ReadonlySet<string> = new Set([
  "execute_command",
  "exec_py",
  "real_mouse_click",
  "real_keyboard_type",
  "real_mouse_drag",
  "uia_invoke",
  "uia_set_value",
  "save_document",
  "run_taught_task",
]);

function reversibilityFor(tool: string): ActionReversibility {
  return IRREVERSIBLE_TOOLS.has(tool) ? "IRREVERSIBLE" : "REVERSIBLE";
}

const meta = (extra: { worker_id?: string; actor?: string }) => ({ ...extra, timestamp: Date.now() });

export function canonicalDigest(value: unknown): string {
  const stable = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(stable)
      : v && typeof v === "object"
        ? Object.fromEntries(
            Object.entries(v as Record<string, unknown>)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([k, x]) => [k, stable(x)]),
          )
        : v;
  return createHash("sha256").update(JSON.stringify(stable(value))).digest("hex");
}

function buildState(filePath: string): MirrorState {
  const db = new RuntimeDatabase(filePath);
  return { db, leases: new LeaseManager(db), fences: new Map(), aggregates: new Map() };
}

function state(): MirrorState | null {
  if (mirrorBox.broken) return null;
  if (mirrorBox.state) return mirrorBox.state;
  try {
    mirrorBox.state = buildState(join(dataDirectory(), "governance-runtime.sqlite"));
    return mirrorBox.state;
  } catch (error) {
    mirrorBox.broken = true;
    console.error("[governance-mirror] disabled after construction failure:", error instanceof Error ? error.message : error);
    return null;
  }
}

/** Whether the runtime mirror is alive (read-only check; may lazily construct). */
export function governanceMirrorAvailable(): boolean {
  return state() !== null;
}

/** Test isolation hook: point the mirror at an isolated runtime database. */
export function resetGovernanceMirrorForTests(filePath: string): MirrorState | null {
  try {
    mirrorBox.state?.db.close();
  } catch {}
  try {
    mirrorBox.state = buildState(filePath);
    mirrorBox.broken = false;
    return mirrorBox.state;
  } catch (error) {
    mirrorBox.state = undefined;
    mirrorBox.broken = true;
    console.error("[governance-mirror] test state unavailable:", error instanceof Error ? error.message : error);
    return null;
  }
}

function ensureFence(mirror: MirrorState, jobId: string): number {
  const cached = mirror.fences.get(jobId);
  if (cached !== undefined) return cached;
  const lease = mirror.leases.acquireLease(jobId, WORKER_ID, LEASE_DURATION_MS);
  if (!lease.acquired) {
    throw new ConcurrencyException(lease.error || "Governance lease is held elsewhere.");
  }
  mirror.fences.set(jobId, lease.fenceToken);
  return lease.fenceToken;
}

function ensureAggregate(
  mirror: MirrorState,
  jobId: string,
  seed: MissionSeed | undefined,
): JobAggregate {
  const cached = mirror.aggregates.get(jobId);
  if (cached) return cached;
  try {
    const rehydrated = JobAggregate.rehydrate(jobId, mirror.db);
    mirror.aggregates.set(jobId, rehydrated);
    return rehydrated;
  } catch {
    if (!seed) throw new Error(`Governed job not found: ${jobId}`);
    const created = JobAggregate.create(jobId, {
      goal: seed.title,
      owner: "deep-work",
      capability_grants: [],
      budget: {
        max_wall_time_sec: Math.max(60, (seed.budgetMinutes ?? 240) * 60),
        max_tool_calls: 500,
      },
    });
    created.commit(mirror.db, ensureFence(mirror, jobId));
    mirror.aggregates.set(jobId, created);
    return created;
  }
}

/**
 * Runs one mirror operation with lease-fenced commit. On a fencing violation
 * (our cached token went stale, e.g. after a restart takeover) the in-memory
 * cache is dropped and the operation is retried exactly once against a fresh
 * rehydration, so the retry re-raises only the event that failed to commit.
 */
function withGovernedJob(
  jobId: string,
  seed: MissionSeed | undefined,
  operation: (aggregate: JobAggregate) => void,
): void {
  const mirror = state();
  if (!mirror) return;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const aggregate = ensureAggregate(mirror, jobId, seed);
      const before = aggregate.uncommittedEvents.length;
      operation(aggregate);
      if (aggregate.uncommittedEvents.length === before) return;
      aggregate.commit(mirror.db, ensureFence(mirror, jobId));
      return;
    } catch (error) {
      if (error instanceof ConcurrencyException && attempt === 0) {
        mirror.fences.delete(jobId);
        mirror.aggregates.delete(jobId);
        continue;
      }
      throw error;
    }
  }
}

function mirrorStep(
  missionId: string,
  seed: MissionSeed | undefined,
  step: ActionStep,
  settle: (aggregate: JobAggregate) => void,
): void {
  const jobId = `job_dwm_${missionId}`;
  withGovernedJob(jobId, seed ?? { title: "Deep Work mission" }, (aggregate) => {
    aggregate.raiseEvent("StepProposed", { step }, meta({ worker_id: WORKER_ID }));
    settle(aggregate);
  });
}

// ---------------------------------------------------------------------------
// Public mirror API — every function is failure-isolated and never throws.
// ---------------------------------------------------------------------------

export function mirrorMissionCreated(mission: {
  id: string;
  title: string;
  budgetMinutes?: number;
}): void {
  try {
    const mirror = state();
    if (!mirror) return;
    const jobId = `job_dwm_${mission.id}`;
    if (mirror.aggregates.has(jobId)) return;
    withGovernedJob(jobId, { title: mission.title, budgetMinutes: mission.budgetMinutes }, () => {});
  } catch (error) {
    console.error("[governance-mirror] mission_created:", error instanceof Error ? error.message : error);
  }
}

export function mirrorToolCallStarted(call: {
  id: string;
  missionId: string;
  tool: string;
  arguments: Record<string, unknown>;
}): void {
  try {
    const step: ActionStep = {
      step_id: call.id,
      title: call.tool,
      tool: call.tool,
      reversibility: reversibilityFor(call.tool),
      input_params: { digest: canonicalDigest(call.arguments) },
      status: "PENDING",
      retry_count: 0,
      max_retries: 0,
    };
    mirrorStep(call.missionId, undefined, step, (aggregate) => {
      aggregate.raiseEvent(
        "StepActionExecuting",
        { step_id: step.step_id, tool: step.tool, input_params: step.input_params, reversibility: step.reversibility },
        meta({ worker_id: WORKER_ID }),
      );
    });
  } catch (error) {
    console.error("[governance-mirror] tool_started:", error instanceof Error ? error.message : error);
  }
}

export function mirrorToolCallFinished(call: {
  id: string;
  missionId: string;
  tool: string;
  ok: boolean;
  compactResult: string;
  error?: string;
}): void {
  try {
    const evidenceHash = createHash("sha256").update(call.compactResult).digest("hex");
    // The step was already proposed at start time; this only settles it.
    withGovernedJob(`job_dwm_${call.missionId}`, { title: "Deep Work mission" }, (aggregate) => {
      if (call.ok) {
        aggregate.raiseEvent(
          "StepCompleted",
          { step_id: call.id, output: { ok: true }, evidence_hash: evidenceHash, cost_usd: 0 },
          meta({ worker_id: WORKER_ID }),
        );
      } else {
        aggregate.raiseEvent(
          "StepFailed",
          { step_id: call.id, error: call.error || "tool call failed", reversibility: reversibilityFor(call.tool), can_retry: false },
          meta({ worker_id: WORKER_ID }),
        );
      }
    });
  } catch (error) {
    console.error("[governance-mirror] tool_finished:", error instanceof Error ? error.message : error);
  }
}

export function mirrorMissionStatus(
  mission: { id: string; title: string; status: string; elapsedMs?: number },
): void {
  try {
    const jobId = `job_dwm_${mission.id}`;
    const seed = { title: mission.title };
    if (mission.status === "completed") {
      withGovernedJob(jobId, seed, (aggregate) => {
        aggregate.raiseEvent("JobSucceeded", {
          outcome: {
            artifact_references: [],
            total_cost_usd: 0,
            termination_reason: "mission_completed",
            wall_time_ms: mission.elapsedMs ?? 0,
          },
        }, meta({ actor: WORKER_ID }));
      });
    } else if (mission.status === "failed") {
      withGovernedJob(jobId, seed, (aggregate) => {
        aggregate.raiseEvent("JobFailed", { reason: "mission_failed", code: "MISSION_FAILED" }, meta({ actor: WORKER_ID }));
      });
    } else if (mission.status === "cancelled") {
      withGovernedJob(jobId, seed, (aggregate) => {
        aggregate.raiseEvent("JobCancelled", { reason: "operator_cancelled", actor: "operator" }, meta({ actor: WORKER_ID }));
      });
    } else {
      return;
    }
    const mirror = state();
    if (mirror) {
      const fence = mirror.fences.get(jobId);
      if (fence !== undefined) {
        mirror.leases.releaseLease(jobId, WORKER_ID, fence);
        mirror.fences.delete(jobId);
        mirror.aggregates.delete(jobId);
      }
    }
  } catch (error) {
    console.error("[governance-mirror] mission_status:", error instanceof Error ? error.message : error);
  }
}

// ---------------------------------------------------------------------------
// Read model — operator timeline for the API route and the MCP tool.
// ---------------------------------------------------------------------------

export type GovernanceTimeline = {
  jobId: string;
  found: boolean;
  status?: string;
  goal?: string;
  toolCalls: number;
  failedToolCalls: number;
  evidenceCount: number;
  events: Array<{ sequence: number; type: string; at: number; stepId?: string; tool?: string }>;
};

export function getGovernanceTimeline(missionId: string): GovernanceTimeline {
  const jobId = `job_dwm_${missionId}`;
  const empty: GovernanceTimeline = { jobId, found: false, toolCalls: 0, failedToolCalls: 0, evidenceCount: 0, events: [] };
  const mirror = state();
  if (!mirror) return empty;
  try {
    const rows = mirror.db
      .prepare<{ event_type: string; sequence_num: number; payload: string; created_at: number }>(
        "SELECT event_type, sequence_num, payload, created_at FROM job_ledger WHERE job_id = ? ORDER BY sequence_num ASC",
      )
      .all(jobId);
    if (rows.length === 0) return empty;
    const timeline: GovernanceTimeline = { jobId, found: true, toolCalls: 0, failedToolCalls: 0, evidenceCount: 0, events: [] };
    for (const row of rows) {
      let payload: Record<string, unknown> = {};
      try {
        payload = JSON.parse(row.payload) as Record<string, unknown>;
      } catch {
        payload = {};
      }
      const stepId = typeof payload.step_id === "string" ? payload.step_id : undefined;
      if (row.event_type === "StepActionExecuting") timeline.toolCalls += 1;
      if (row.event_type === "StepFailed") timeline.failedToolCalls += 1;
      if (row.event_type === "StepCompleted") timeline.evidenceCount += 1;
      timeline.events.push({
        sequence: row.sequence_num,
        type: row.event_type,
        at: row.created_at,
        stepId,
        tool: typeof payload.tool === "string" ? payload.tool : undefined,
      });
      if (row.event_type === "JobCreated" && typeof payload.goal === "string") timeline.goal = payload.goal;
    }
    const terminal = [...rows].reverse().find((row) =>
      row.event_type === "JobSucceeded" || row.event_type === "JobFailed" || row.event_type === "JobCancelled");
    timeline.status = terminal ? terminal.event_type.replace("Job", "") : "RUNNING";
    return timeline;
  } catch {
    return empty;
  }
}

export function listGovernedJobs(limit = 20): Array<{ jobId: string; events: number; lastEvent: string; lastAt: number }> {
  const mirror = state();
  if (!mirror) return [];
  try {
    return mirror.db
      .prepare<{ job_id: string; events: number; last_event: string; last_at: number }>(
        `SELECT job_id, COUNT(*) AS events, MAX(event_type) AS last_event, MAX(created_at) AS last_at
         FROM job_ledger GROUP BY job_id ORDER BY last_at DESC LIMIT ?`,
      )
      .all(Math.max(1, Math.min(limit, 100)))
      .map((row) => ({ jobId: row.job_id, events: row.events, lastEvent: row.last_event, lastAt: row.last_at }));
  } catch {
    return [];
  }
}
