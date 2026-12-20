import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { registerHooks } from "node:module";
import { test } from "node:test";
import type { ActionExecutionResult, ComputerActionStep, MissionSubTask, ScreenState } from "../lib/computer-use-types";
import { missionSourceUrl, verifyMissionAction } from "../lib/mission-verification";
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") return { url: "data:text/javascript,export {};", shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "data:text/javascript,export {};") return { format: "commonjs", source: "module.exports = {};", shortCircuit: true };
    return nextLoad(url, context);
  },
});

let store!: typeof import("../lib/server/computer-skills-store");
let orchestrator!: typeof import("../lib/server/mission-orchestrator");
const loaded = Promise.all([
  import("../lib/server/computer-skills-store"),
  import("../lib/server/mission-orchestrator"),
]).then(([storeModule, orchestratorModule]) => { store = storeModule; orchestrator = orchestratorModule; });

const sourceUrl = "https://example.org/report";
const expectedText = "revenue rose by seven percent";

function screen(contentSnippet = expectedText, url = sourceUrl, capturedAt = new Date().toISOString()): ScreenState {
  return { url, title: "Annual report", viewport: { width: 1000, height: 700 }, elements: [], scrollOffset: { x: 0, y: 0 }, contentSnippet, capturedAt };
}

function missionDb() {
  const database = new DatabaseSync(":memory:");
  store.initializeComputerSkillsStore(database);
  return database;
}

function task(): MissionSubTask {
  return { id: "source-review", title: "Verify source", status: "pending", completedActions: 0, actions: [
    { id: "navigate", action: "navigate", description: "Fetch source", value: sourceUrl },
    { id: "extract", action: "extract_data", description: "Observe outcome", expectedResult: expectedText },
  ] };
}

function createMission(database: DatabaseSync, subtasks = [task()]) {
  return store.createAutonomousMission(database, { goal: `Read ${sourceUrl}`, status: "running", mode: "interactive", userAway: false, plannedSubtasks: subtasks, currentSubtaskIndex: 0, totalSubtasks: subtasks.length });
}

function result(action: ComputerActionStep, content = expectedText, url = sourceUrl): ActionExecutionResult {
  const observed = screen(content, url);
  return { action, success: true, durationMs: 1, screenState: observed,
    output: action.action === "extract_data"
      ? { extractedCount: 1, items: [{ content }], sourceUrl: url }
      : { url, title: observed.title } };
}

test("research plans declare a user supplied outcome before action and reject missing sources", async () => {
  await loaded;
  assert.equal(missionSourceUrl("Read http://example.org/report"), null);
  assert.equal(missionSourceUrl("Read https://example.org/report?access_token=private"), null);
  assert.equal(missionSourceUrl("Read (https://example.org/report)."), sourceUrl);
  await assert.rejects(orchestrator.planMission("Read a report", expectedText), /HTTPS source URL/);
  await assert.rejects(orchestrator.planMission(`Read ${sourceUrl}`, ""), /literal text/);
  const planned = await orchestrator.planMission(`Read ${sourceUrl}`, expectedText);
  assert.deepEqual(planned[0].actions.map((action) => action.action), ["navigate", "extract_data"]);
  assert.equal(planned[0].actions[1].expectedResult, expectedText);
});

test("mission writes require a same-origin request and reject oversized payloads before database access", async () => {
  await loaded;
  const collection = await import("../app/api/computer-use/missions/route");
  const detail = await import("../app/api/computer-use/missions/[id]/route");
  const request = (body: string, origin?: string) => new Request("http://localhost/api/computer-use/missions", {
    method: "POST", headers: { "content-type": "application/json", ...(origin ? { origin } : {}) }, body,
  });
  assert.equal((await collection.POST(request("{}"))).status, 403);
  assert.equal((await collection.POST(request("{}", "http://elsewhere.test"))).status, 403);
  assert.equal((await collection.POST(request("x".repeat(4097), "http://localhost"))).status, 413);
  assert.equal((await collection.POST(request("{", "http://localhost"))).status, 400);
  const props = { params: Promise.resolve({ id: "unused" }) };
  assert.equal((await detail.POST(request("{}"), props)).status, 403);
  assert.equal((await detail.POST(request("x".repeat(1025), "http://localhost"), props)).status, 413);
});

test("verification rejects wrong source, stale observations, and unrelated extraction", () => {
  const extract = task().actions[1];
  const context = { sourceUrl, observedAfterMs: Date.now() };
  assert.match(verifyMissionAction(extract, result(extract, expectedText, "https://other.example/report"), context).reason, /different source/);
  const stale = result(extract);
  stale.screenState = screen(expectedText, sourceUrl, new Date(Date.now() - 120_000).toISOString());
  assert.match(verifyMissionAction(extract, stale, context).reason, /stale/);
  assert.equal(verifyMissionAction(extract, result(extract, "different material"), context).verified, false);
  assert.equal(verifyMissionAction(extract, result(extract, "REVENUE  ROSE BY SEVEN PERCENT"), context).verified, true);
  const wait: ComputerActionStep = { id: "wait", action: "wait_for", description: "Wait" };
  assert.equal(verifyMissionAction(wait, { action: wait, success: true, durationMs: 20 }, context).reason, "Wait elapsed; no external outcome implied.");
});

test("cancel during an in-flight fetch wins and records no completed checkpoint", async () => {
  await loaded;
  const database = missionDb();
  try {
    const mission = createMission(database);
    let release!: (value: ActionExecutionResult) => void;
    const pending = new Promise<ActionExecutionResult>((resolve) => { release = resolve; });
    const running = orchestrator.executeNextMissionStep(database, mission.id, { executeAction: async () => pending, schedule: () => {} });
    store.updateAutonomousMission(database, mission.id, { status: "cancelled" });
    release(result(task().actions[0]));
    await running;
    const current = store.getAutonomousMission(database, mission.id)!;
    assert.equal(current.status, "cancelled");
    assert.equal(current.plannedSubtasks[0].completedActions, 0);
    assert.equal(store.listComputerUseLogs(database, mission.id).length, 0);
  } finally { database.close(); }
});

test("pause then resume discards the earlier fetch; a fresh retry advances once", async () => {
  await loaded;
  const database = missionDb();
  try {
    const mission = createMission(database);
    let release!: (value: ActionExecutionResult) => void;
    const pending = new Promise<ActionExecutionResult>((resolve) => { release = resolve; });
    const scheduled: Array<() => void> = [];
    const dependencies = { executeAction: async (action: ComputerActionStep) => {
      if (!release) return result(action);
      return pending;
    }, schedule: (run: () => void) => { scheduled.push(run); } };
    const earlier = orchestrator.executeNextMissionStep(database, mission.id, dependencies);
    store.updateAutonomousMission(database, mission.id, { status: "paused" });
    store.updateAutonomousMission(database, mission.id, { status: "running" });
    release(result(task().actions[0]));
    await earlier;
    assert.equal(store.getAutonomousMission(database, mission.id)!.plannedSubtasks[0].completedActions, 0);
    assert.equal(scheduled.length, 1);
    // Replace the old promise with a fresh observation for the scheduled retry.
    release = undefined as unknown as typeof release;
    scheduled.shift()!();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(store.getAutonomousMission(database, mission.id)!.plannedSubtasks[0].completedActions, 1);
    assert.equal(store.listComputerUseLogs(database, mission.id).length, 1);
  } finally { database.close(); }
});

test("a failed old fetch cannot pause a newly resumed attempt", async () => {
  await loaded;
  const database = missionDb();
  try {
    const mission = createMission(database);
    let rejectFetch!: (reason: Error) => void;
    const pending = new Promise<ActionExecutionResult>((_resolve, reject) => { rejectFetch = reject; });
    const scheduled: Array<() => void> = [];
    const running = orchestrator.executeNextMissionStep(database, mission.id, {
      executeAction: async () => pending,
      schedule: (run) => { scheduled.push(run); },
    });
    store.updateAutonomousMission(database, mission.id, { status: "paused" });
    store.updateAutonomousMission(database, mission.id, { status: "running" });
    rejectFetch(new Error("Old request timed out"));
    await running;
    assert.equal(store.getAutonomousMission(database, mission.id)?.status, "running");
    assert.equal(scheduled.length, 1);
  } finally { database.close(); }
});

test("a fresh two-step run completes only after its outcome is observed", async () => {
  await loaded;
  const database = missionDb();
  try {
    const mission = createMission(database);
    const scheduled: Array<() => void> = [];
    const dependencies = {
      executeAction: async (action: ComputerActionStep) => result(action),
      fetchAndPerceiveScreen: async () => screen(),
      schedule: (run: () => void) => { scheduled.push(run); },
    };
    await orchestrator.executeNextMissionStep(database, mission.id, dependencies);
    assert.equal(store.getAutonomousMission(database, mission.id)?.status, "running");
    scheduled.shift()!();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(store.getAutonomousMission(database, mission.id)?.plannedSubtasks[0].completedActions, 2);
    scheduled.shift()!();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const done = store.getAutonomousMission(database, mission.id);
    assert.equal(done?.status, "completed");
    assert.equal(store.listComputerUseLogs(database, mission.id).length, 2);
    assert.equal(done?.debrief?.artifactsCreated.length, 0);
  } finally { database.close(); }
});

test("finalization requires a recorded matching outcome; successful debrief states only observed facts", async () => {
  await loaded;
  const database = missionDb();
  try {
    const completed = task();
    completed.status = "completed";
    completed.completedActions = completed.actions.length;
    const mission = createMission(database, [completed]);
    store.updateAutonomousMission(database, mission.id, { currentSubtaskIndex: 1 });
    const noEvidence = await orchestrator.executeNextMissionStep(database, mission.id);
    assert.equal(noEvidence?.status, "paused");
    assert.match(noEvidence?.error || "", /No predeclared outcome/);

    store.updateAutonomousMission(database, mission.id, { status: "running" });
    store.recordComputerUseLog(database, { id: "wrong", missionId: mission.id, stepNumber: 2, actionType: "extract_data", actionPayload: completed.actions[1], result: result(completed.actions[1], "unrelated text"), executedAt: new Date().toISOString() });
    assert.equal((await orchestrator.executeNextMissionStep(database, mission.id))?.status, "paused");

    store.updateAutonomousMission(database, mission.id, { status: "running" });
    store.recordComputerUseLog(database, { id: "right", missionId: mission.id, stepNumber: 2, actionType: "extract_data", actionPayload: completed.actions[1], result: result(completed.actions[1]), executedAt: new Date(Date.now() + 1000).toISOString() });
    const done = await orchestrator.executeNextMissionStep(database, mission.id);
    assert.equal(done?.status, "completed");
    assert.match(done?.debrief?.summary || "", /revenue rose by seven percent/);
    assert.deepEqual(done?.debrief?.artifactsCreated, []);
  } finally { database.close(); }
});
