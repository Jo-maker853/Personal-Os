import { missionSourceUrl, READ_ONLY_MISSION_ACTIONS, verifyMissionAction } from "@/lib/mission-verification";
import "server-only";

import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  AutonomousMission,
  MissionSubTask,
  ExecutiveDebrief,
  AgentInputMode,
} from "@/lib/computer-use-types";
import {
  createAutonomousMission,
  getAutonomousMission,
  updateAutonomousMission,
  recordComputerUseLog,
  getActiveAutonomousMission,
  listAutonomousMissions,
  listComputerUseLogs,
} from "@/lib/server/computer-skills-store";
import { executeAction, fetchAndPerceiveScreen } from "@/lib/server/computer-use-engine";

export async function planMission(goal: string, expectedOutcome: string): Promise<MissionSubTask[]> {
  const url = missionSourceUrl(goal);
  if (!url) throw new Error("A public HTTPS source URL is required for a research mission.");
  const expected = expectedOutcome.trim();
  if (expected.length < 3 || expected.length > 160) throw new Error("Describe 3–160 characters of literal text the source must contain before the mission can complete.");
  return [{ id: "source-review", title: "Verify the requested source", status: "pending", completedActions: 0, actions: [
    { id: "fetch-source", action: "navigate", description: "Fetch the requested public source", value: url },
    { id: "extract-source", action: "extract_data", description: "Observe the requested text in the source", expectedResult: expected },
  ] }];
}

export async function startAutonomousMission(
  database: DatabaseSync,
  params: {
    goal: string;
    expectedOutcome: string;
    mode?: "away" | "interactive";
    userAway?: boolean;
    inputMode?: AgentInputMode;
  },
): Promise<AutonomousMission> {
  const { goal, mode = "away", userAway = true } = params;
  if (typeof goal !== "string" || goal.trim().length < 1 || goal.length > 2000) throw new Error("A mission goal of 1–2000 characters is required.");
  if (typeof params.expectedOutcome !== "string") throw new Error("Specify the text the source must contain before starting.");
  if (params.inputMode && params.inputMode !== "agent_owned") throw new Error("Missions currently support verified public-page research only. Use a consent session for manual device actions.");
  const plannedSubtasks = await planMission(goal, params.expectedOutcome);
  if (!plannedSubtasks.length || plannedSubtasks.some(task => !task.actions.length)) throw new Error("The planner returned an empty task. Provide a concrete URL and objective.");

  // Multi-mission queue: a mission arriving while another runs is queued and
  // auto-promoted the moment the active mission completes or is cancelled.
  const active = getActiveAutonomousMission(database);
  const mustQueue = Boolean(active && (active.status === "running" || active.status === "planning"));

  const mission = createAutonomousMission(database, {
    id: `mission_${randomUUID().replace(/-/g, "").slice(0, 10)}`,
    goal,
    status: mustQueue ? "queued" : "running",
    mode,
    userAway,
    plannedSubtasks,
    currentSubtaskIndex: 0,
    totalSubtasks: plannedSubtasks.length,
  });

  // Research never borrows the user's mouse or keyboard.
  missionInputModes.set(mission.id, "agent_owned");

  if (!mustQueue) {
    // Launch background execution tick asynchronously
    setTimeout(() => {
      void executeNextMissionStep(database, mission.id);
    }, 100);
  }

  return mission;
}

// Moves the oldest queued mission into running and starts its execution tick.
// Called whenever a mission reaches a terminal state (completed or cancelled).
export function promoteNextQueuedMission(database: DatabaseSync): AutonomousMission | null {
  const queued = listAutonomousMissions(database, 50)
    .filter((mission) => mission.status === "queued")
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))[0];
  if (!queued) return null;
  const promoted = updateAutonomousMission(database, queued.id, { status: "running", error: "" }, queued.revision);
  if (!promoted) return null;
  missionInputModes.set(promoted.id, "agent_owned");
  setTimeout(() => {
    void executeNextMissionStep(database, promoted.id);
  }, 100);
  return promoted;
}

// Cursor continuity for running missions lives with the process that drives
// them, so consecutive actions move the agent's own mouse from its last pose.
const missionCursors = new Map<string, { x: number; y: number }>();

// Input-mode continuity: which motor system each mission is allowed to use.
const missionInputModes = new Map<string, AgentInputMode>();

type MissionDependencies = {
  executeAction?: typeof executeAction;
  fetchAndPerceiveScreen?: typeof fetchAndPerceiveScreen;
  schedule?: (task: () => void, delayMs: number) => void;
};

function scheduleNext(database: DatabaseSync, missionId: string, delayMs: number, dependencies: MissionDependencies): void {
  (dependencies.schedule || ((task, delay) => { setTimeout(task, delay); }))(
    () => { void executeNextMissionStep(database, missionId, dependencies); }, delayMs);
}

export function getMissionInputMode(missionId: string): AgentInputMode {
  return missionInputModes.get(missionId) || "agent_owned";
}

async function executeMissionStep(
  database: DatabaseSync,
  missionId: string,
  dependencies: MissionDependencies,
): Promise<AutonomousMission | null> {
  const mission = getAutonomousMission(database, missionId);
  if (!mission || mission.status !== "running") return null;

  const currentIdx = mission.currentSubtaskIndex;
  if (currentIdx >= mission.plannedSubtasks.length) {
    return completeMission(database, mission);
  }

  const currentSubtask = mission.plannedSubtasks[currentIdx];
  const nextActionIdx = currentSubtask.completedActions;

  if (nextActionIdx >= currentSubtask.actions.length) {
    // Current subtask done, advance to next
    currentSubtask.status = "completed";
    const nextSubtaskIndex = currentIdx + 1;
    const advanced = updateAutonomousMission(database, missionId, {
      plannedSubtasks: mission.plannedSubtasks,
      currentSubtaskIndex: nextSubtaskIndex,
    }, mission.revision);
    if (!advanced) return getAutonomousMission(database, missionId);

    if (nextSubtaskIndex >= mission.plannedSubtasks.length) {
      return completeMission(database, advanced);
    }
    // Schedule next
    scheduleNext(database, missionId, 500, dependencies);
    return getAutonomousMission(database, missionId);
  }

  const action = currentSubtask.actions[nextActionIdx];
  currentSubtask.status = "running";
  const sourceUrl = mission.plannedSubtasks[0]?.actions.find((step) => step.action === "navigate")?.value;
  const startedAt = Date.now();

  // Re-fetch before extraction; a cached prior screen cannot prove a resumed checkpoint.
  const sourceScreen = action.action === "extract_data" && sourceUrl
    ? await (dependencies.fetchAndPerceiveScreen || fetchAndPerceiveScreen)(sourceUrl)
    : mission.currentScreen;
  const execResult = READ_ONLY_MISSION_ACTIONS.has(action.action)
    ? await (dependencies.executeAction || executeAction)(action, sourceScreen, { cursorFrom: missionCursors.get(mission.id) || { x: 500, y: 260 }, inputMode: "agent_owned" })
    : { success: false, action, durationMs: 0, error: "This step needs a real browser or desktop executor with individual confirmation. Public-page research supports navigate, extract_data, and wait_for only." };
  // Every control transition changes the revision, so pause then resume also
  // invalidates an in-flight fetch from the earlier attempt.
  const latest = getAutonomousMission(database, missionId);
  if (latest?.status !== "running" || latest.revision !== mission.revision) {
    if (latest?.status === "running") scheduleNext(database, missionId, 0, dependencies);
    return latest;
  }
  const verification = verifyMissionAction(action, execResult, { sourceUrl, observedAfterMs: startedAt });
  if (execResult.cursorPosition) {
    missionCursors.set(mission.id, execResult.cursorPosition);
  }

  if (verification.verified) currentSubtask.completedActions += 1;
  const nextScreen = execResult.screenState || sourceScreen;

  const updated = updateAutonomousMission(database, missionId, {
    plannedSubtasks: mission.plannedSubtasks,
    currentScreen: nextScreen,
    activeAction: action,
    status: verification.verified ? "running" : "paused",
    error: verification.verified ? "" : verification.reason,
  }, mission.revision);
  if (!updated) return getAutonomousMission(database, missionId);

  recordComputerUseLog(database, {
    id: `log_${randomUUID().replace(/-/g, "").slice(0, 10)}`,
    missionId: mission.id,
    stepNumber: nextActionIdx + 1,
    actionType: action.action,
    actionPayload: action,
    thought: `Autonomous execution of ${action.description}`,
    result: { ...execResult, verification },
    cursorPosition: execResult.cursorPosition,
    screenUrl: nextScreen?.url,
    screenTitle: nextScreen?.title,
    executedAt: new Date().toISOString(),
  });

  if (!verification.verified) return updated;

  // Schedule only after the verified checkpoint has been saved.
  scheduleNext(database, missionId, 1200, dependencies);

  return updated;
}

function completeMission(database: DatabaseSync, mission: AutonomousMission): AutonomousMission {
  const sourceUrl = mission.plannedSubtasks[0]?.actions.find((step) => step.action === "navigate")?.value;
  const outcomeAction = mission.plannedSubtasks.flatMap((task) => task.actions)
    .find((step) => step.action === "extract_data" && step.expectedResult?.trim());
  const logs = listComputerUseLogs(database, mission.id, 50);
  const evidenceLog = logs.find((log) => log.actionPayload.id === outcomeAction?.id);
  const evidence = outcomeAction && evidenceLog
    ? verifyMissionAction(outcomeAction, evidenceLog.result, {
        sourceUrl,
        observedAfterMs: Date.parse(mission.createdAt),
      })
    : { verified: false, reason: "No predeclared outcome and matching source evidence were recorded." };
  const allStepsVerified = mission.plannedSubtasks.every((task) =>
    task.completedActions === task.actions.length && task.status === "completed");
  if (!allStepsVerified || !evidence.verified) {
    return updateAutonomousMission(database, mission.id, {
      status: "paused",
      error: evidence.verified ? "Some steps lack verified checkpoints." : evidence.reason,
    }, mission.revision) || getAutonomousMission(database, mission.id) || mission;
  }

  const durationMs = Math.max(0, Date.now() - Date.parse(mission.createdAt));
  const debrief: ExecutiveDebrief = {
    summary: `Verified “${outcomeAction!.expectedResult}” in the requested public source.`,
    tasksCompleted: mission.plannedSubtasks.length,
    totalTasks: mission.totalSubtasks,
    actionsExecuted: mission.plannedSubtasks.reduce((sum, task) => sum + task.completedActions, 0),
    durationMs,
    highlights: [
      `Source: ${sourceUrl}`,
      `Observed page: ${evidenceLog!.result.screenState?.title || "Untitled page"}`,
    ],
    artifactsCreated: [],
    errorsMitigated: [],
    returnMessage: "The requested source text was observed. Review the checkpoint evidence.",
  };
  const updated = updateAutonomousMission(database, mission.id, {
    status: "completed",
    debrief,
    completedAt: new Date().toISOString(),
    durationMs,
    error: "",
  }, mission.revision);
  if (updated) {
    missionCursors.delete(mission.id);
    missionInputModes.delete(mission.id);
    // Auto-start the next queued mission, if any.
    promoteNextQueuedMission(database);
  }
  return updated || getAutonomousMission(database, mission.id) || mission;
}

export function tickActiveAutonomousMissions(database: DatabaseSync): void {
  const active = getActiveAutonomousMission(database);
  if (active && active.status === "running") {
    void executeNextMissionStep(database, active.id);
  }
}

// Prevent scheduler ticks and local timers from executing the same checkpoint twice.
const executingMissions = new Set<string>();
export async function executeNextMissionStep(database: DatabaseSync, missionId: string, dependencies: MissionDependencies = {}): Promise<AutonomousMission | null> {
  if (executingMissions.has(missionId)) return getAutonomousMission(database, missionId);
  executingMissions.add(missionId);
  const startedRevision = getAutonomousMission(database, missionId)?.revision;
  try { return await executeMissionStep(database, missionId, dependencies); }
  catch (error) {
    const current = getAutonomousMission(database, missionId);
    if (current?.status !== "running") return current;
    if (current.revision !== startedRevision) {
      scheduleNext(database, missionId, 0, dependencies);
      return current;
    }
    return updateAutonomousMission(database, missionId, { status: "paused", error: error instanceof Error ? error.message : "Execution failed; checkpoint retained." }, startedRevision);
  } finally { executingMissions.delete(missionId); }
}
