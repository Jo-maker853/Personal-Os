import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { existsSync, mkdtempSync, rmSync, rmdirSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";

const fixtures: Record<string, string> = {
  "server-only": "module.exports = {};",
  "@/lib/server/database": "module.exports = { getDatabase: () => globalThis.__deepWorkTestDatabase };",
  "@/lib/server/settings": "module.exports = { readSettings: async () => ({}) };",
  "@/lib/server/ai": "module.exports = { runConfiguredAiStream: async (_, options) => ({ text: await globalThis.__deepWorkTestModel(options.prompt) }) };",
  "@/lib/server/jarvis-agent": "module.exports = { dispatchJarvisTool: async (tool, args) => globalThis.__deepWorkTestDispatch(tool, args) };",
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (fixtures[specifier]) return { url: `data:text/javascript,deep-work-fixture-${encodeURIComponent(specifier)}`, shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    const key = Object.keys(fixtures).find(key => url === `data:text/javascript,deep-work-fixture-${encodeURIComponent(key)}`);
    if (key) return { format: "commonjs", source: fixtures[key], shortCircuit: true };
    return nextLoad(url, context);
  },
});

let store: typeof import("../lib/server/deep-work-store");
let engine: typeof import("../lib/server/deep-work-engine");
let policy: typeof import("../lib/deep-work-policy");
test.before(async () => {
  store = await import("../lib/server/deep-work-store");
  engine = await import("../lib/server/deep-work-engine");
  policy = await import("../lib/deep-work-policy");
});
let db: DatabaseSync;
const realTimeout = setTimeout;

async function until(predicate: () => boolean) {
  const deadline = Date.now() + 5000;
  while (!predicate() && Date.now() < deadline) {
    await new Promise(resolve => realTimeout(resolve, 5));
    test.mock.timers.tick(10_000);
  }
  assert.ok(predicate(), `Mission runner did not reach expected state within 5 seconds: ${JSON.stringify(db ? store.listDeepWorkMissions(db) : [])}`);
}

test.beforeEach(async () => {
  test.mock.timers.enable({ apis: ["setTimeout"] });
  const state = (globalThis as typeof globalThis & { __deepWorkEngine: { runnerBusy: boolean; bootRecovered: boolean } }).__deepWorkEngine;
  await until(() => !state.runnerBusy);
  db?.close();
  db = store.initializeDeepWorkStore(new DatabaseSync(":memory:"));
  Object.assign(globalThis, { __deepWorkTestDatabase: db, __deepWorkTestModel: async () => "invalid", __deepWorkTestDispatch: async () => ({ ok: true, data: { path: "C:\\Documents\\Jarvis\\verified.md" } }) });
  state.bootRecovered = true;
});
test.afterEach(async () => {
  for (const mission of store.listDeepWorkMissions(db)) engine.cancelDeepWorkMission(mission.id);
  await until(() => !(globalThis as typeof globalThis & { __deepWorkEngine: { runnerBusy: boolean } }).__deepWorkEngine.runnerBusy);
  test.mock.timers.reset();
});

function seed(id: string, status: "planning" | "queued" | "running" | "paused" = "queued") {
  store.createDeepWorkMission(db, { id, objective: "Research current on-device AI and save a report", title: "Research", missionType: "research", source: "chat", status });
  store.insertDeepWorkStages(db, [{ id: `${id}_s1`, missionId: id, idx: 0, agent: "researcher", title: "Gather evidence", instruction: "Search actual papers; compare the findings", acceptance: "Actual research results support a sourced digest" }]);
}

test("additive schema migration retains old mission data", () => {
  const old = new DatabaseSync(":memory:");
  old.exec("CREATE TABLE deep_work_missions (id TEXT PRIMARY KEY, objective TEXT, title TEXT, mission_type TEXT, source TEXT, status TEXT, status_note TEXT, operator_answer TEXT, created_at TEXT, updated_at TEXT, started_at TEXT, finished_at TEXT); INSERT INTO deep_work_missions (id, objective, title, status, created_at, updated_at) VALUES ('legacy', 'keep', 'Keep', 'paused', 'now', 'now')");
  store.initializeDeepWorkStore(old);
  assert.equal(store.getDeepWorkMission(old, "legacy")?.objective, "keep");
  assert.equal(store.getDeepWorkMission(old, "legacy")?.budgetMinutes, 240);
  store.initializeDeepWorkStore(old);
  old.close();
});

test("tool ledger distinguishes successful, failed and uncertain actions", () => {
  seed("ledger", "paused");
  store.startDeepWorkToolCall(db, { id: "a", missionId: "ledger", stageId: "ledger_s1", tool: "research_papers", arguments: { query: "AI" } });
  assert.equal(store.listDeepWorkToolCalls(db, "ledger_s1")[0].status, "started");
  store.finishDeepWorkToolCall(db, "a", { ok: false, error: { code: "TIMEOUT", message: "timeout", retryable: true } });
  assert.equal(store.listDeepWorkToolCalls(db, "ledger_s1")[0].result?.ok, false);
  assert.ok(policy.stageEvidenceFailure([], "STAGE RESULT: done"));
  assert.ok(policy.stageEvidenceFailure(["research_papers"], "INCOMPLETE: step budget reached"));
});

test("research specialists cannot run arbitrary tools or kill processes", () => {
  assert.equal(policy.deepWorkToolAllowed("researcher", "exec_py", {}), false);
  assert.equal(policy.deepWorkToolAllowed("researcher", "deep_work_start", {}), false);
  assert.equal(policy.deepWorkToolAllowed("engineer", "manage_processes", { action: "kill" }), false);
  assert.equal(policy.deepWorkToolAllowed("engineer", "manage_processes", { action: "list" }), true);
  assert.throws(() => policy.normalizeDeepWorkBudget(481));
  assert.throws(() => policy.normalizeDeepWorkBudget("60"));
  assert.equal(policy.canonicalDeepWorkArguments({ a: 1, nested: { c: 2, b: 3 } }), policy.canonicalDeepWorkArguments({ nested: { b: 3, c: 2 }, a: 1 }));
});

test("boot recovery preserves deliberate pause and holds uncertain tool calls", () => {
  seed("manual", "paused"); seed("orphan", "running"); seed("uncertain", "running");
  store.startDeepWorkToolCall(db, { id: "pending", missionId: "uncertain", stageId: "uncertain_s1", tool: "real_mouse_click", arguments: { xNorm: 0.2, yNorm: 0.3 } });
  store.createDeepWorkMission(db, { id: "planner", objective: "Research AI", title: "AI", missionType: "auto", source: "chat", status: "planning" });
  (globalThis as typeof globalThis & { __deepWorkEngine: { bootRecovered: boolean } }).__deepWorkEngine.bootRecovered = false;
  engine.ensureDeepWorkBootRecovery();
  assert.equal(store.getDeepWorkMission(db, "manual")?.status, "paused");
  assert.equal(store.getDeepWorkMission(db, "orphan")?.status, "queued");
  assert.equal(store.getDeepWorkMission(db, "uncertain")?.status, "awaiting_input");
  assert.ok(store.listDeepWorkStages(db, "planner").length >= 2);
});

test("restart charges elapsed active time and clears the active clock", () => {
  seed("clock", "running");
  store.updateDeepWorkMission(db, "clock", { elapsedMs: 10_000, activeSince: new Date(Date.now() - 20_000).toISOString() });
  (globalThis as typeof globalThis & { __deepWorkEngine: { bootRecovered: boolean } }).__deepWorkEngine.bootRecovered = false;
  engine.ensureDeepWorkBootRecovery();
  assert.ok(store.getDeepWorkMission(db, "clock")!.elapsedMs >= 30_000);
  assert.equal(store.getDeepWorkMission(db, "clock")?.activeSince, undefined);
});

test("unreadable critic never accepts unverified completion", async () => {
  seed("critic");
  Object.assign(globalThis, { __deepWorkTestModel: async (prompt: string) => prompt.includes("mission critic") ? "not JSON" : prompt.includes("[research_papers]") ? "STAGE RESULT: Evidence gathered." : JSON.stringify({ tool: "research_papers", arguments: { query: "AI" } }) });
  engine.tickDeepWorkQueue();
  await until(() => store.getDeepWorkMission(db, "critic")?.status === "awaiting_input");
  assert.equal(store.listDeepWorkStages(db, "critic")[0].status, "failed");
  assert.match(store.listDeepWorkStages(db, "critic")[0].note || "", /unverified/);
});

test("recovery never completes an unfinished stage with exhausted persisted attempts", async () => {
  seed("exhausted");
  store.updateDeepWorkStage(db, "exhausted_s1", { attempts: 3, status: "pending" });
  engine.tickDeepWorkQueue();
  await until(() => store.getDeepWorkMission(db, "exhausted")?.status === "awaiting_input");
  assert.equal(store.listDeepWorkStages(db, "exhausted")[0].status, "failed");
});

test("a failed effect is checkpointed and held without automatic replay", async () => {
  seed("effect");
  db.prepare("UPDATE deep_work_stages SET agent = 'journalist' WHERE id = 'effect_s1'").run();
  let dispatched = 0;
  Object.assign(globalThis, { __deepWorkTestDispatch: async () => { dispatched++; throw new Error("Write returned an error after partial progress"); }, __deepWorkTestModel: async () => '{"tool":"save_document","arguments":{"title":"report","content":"partial"}}' });
  engine.tickDeepWorkQueue();
  await until(() => store.getDeepWorkMission(db, "effect")?.status === "awaiting_input");
  assert.equal(dispatched, 1);
  assert.equal(store.listDeepWorkToolCalls(db, "effect_s1")[0].result?.error?.code, "UNCERTAIN_EFFECT");
});

test("unresolved stage actions hold even when the model proposes different arguments", async () => {
  seed("unresolved");
  store.startDeepWorkToolCall(db, { id: "unclear", missionId: "unresolved", stageId: "unresolved_s1", tool: "save_document", arguments: { title: "old" } });
  let dispatched = 0;
  Object.assign(globalThis, { __deepWorkTestDispatch: async () => { dispatched++; return { ok: true }; }, __deepWorkTestModel: async () => '{"tool":"research_papers","arguments":{"query":"different action"}}' });
  engine.tickDeepWorkQueue();
  await until(() => store.getDeepWorkMission(db, "unresolved")?.status === "awaiting_input");
  assert.equal(dispatched, 0);
});

test("provider fetch inherits abort and does not hide it as a connection failure", async () => {
  const { aiProviderJson } = await import("../lib/ai-provider-http");
  const controller = new AbortController();
  controller.abort(new Error("cancelled by operator"));
  await assert.rejects(aiProviderJson("openai", "https://api.openai.com/test", { signal: controller.signal }, {
    fetcher: async (_input, init) => { assert.equal(init?.signal?.aborted, true); throw new Error("fetch aborted"); },
  }), /cancelled by operator/);
});

test("cancel reaches an executing script without waiting for its timeout", async () => {
  const { runWithExecutionSignal } = await import("../lib/server/execution-context");
  const { executeExecPyTool } = await import("../lib/server/jarvis-device-tools");
  const controller = new AbortController();
  const start = Date.now();
  const pending = runWithExecutionSignal(controller.signal, () => executeExecPyTool({ code: "import time\ntime.sleep(30)", language: "python" }));
  realTimeout(() => controller.abort(), 100);
  const result = await pending;
  assert.ok(Date.now() - start < 5000);
  assert.ok(result.ok === false || result.data?.success === false);
});

test("cancel stops a script's delayed child writer as well as the parent", async () => {
  const { runWithExecutionSignal } = await import("../lib/server/execution-context");
  const { executeExecPyTool } = await import("../lib/server/jarvis-device-tools");
  const dir = mkdtempSync(path.join(tmpdir(), "deep-work-child-"));
  const ready = path.join(dir, "ready.txt");
  const marker = path.join(dir, "escaped.txt");
  const controller = new AbortController();
  const childCode = `import time,pathlib; time.sleep(2); pathlib.Path(${JSON.stringify(marker)}).write_text('escaped')`;
  const code = `import subprocess,sys,time,pathlib\nsubprocess.Popen([sys.executable, '-c', ${JSON.stringify(childCode)}])\npathlib.Path(${JSON.stringify(ready)}).write_text('ready')\ntime.sleep(30)`;
  const pending = runWithExecutionSignal(controller.signal, () => executeExecPyTool({ code, language: "python" }));
  try {
    const deadline = Date.now() + 5000;
    while (!existsSync(ready) && Date.now() < deadline) await new Promise(resolve => realTimeout(resolve, 20));
    assert.ok(existsSync(ready), "Child writer did not start");
    controller.abort();
    await pending;
    await new Promise(resolve => realTimeout(resolve, 2300));
    assert.equal(existsSync(marker), false, "Cancelled script left its child writer running");
  } finally {
    controller.abort();
    await pending;
    rmSync(ready, { force: true }); rmSync(marker, { force: true }); rmdirSync(dir);
  }
});

test("desktop lease drains in-flight work and blocks competing mutations", async () => {
  const lease = await import("../lib/security/desktop-lease");
  let release!: () => void;
  const pending = lease.trackDesktopOperation(() => new Promise<void>(resolve => { release = resolve; }));
  let claimed = false;
  const claim = lease.runWithDesktopOwner("test-mission", async () => { await lease.claimDesktopLease("test-mission"); claimed = true; });
  try {
    assert.equal(claimed, false);
    assert.throws(() => lease.assertDesktopOwnership(), /owns desktop control/);
    lease.runWithDesktopOwner("test-mission", () => lease.assertDesktopOwnership());
    release(); await pending; await claim;
    assert.equal(claimed, true);
  } finally { lease.releaseDesktopLease("test-mission"); }
  lease.assertDesktopOwnership();
});

test("successful tool evidence and affirmative critic complete a mission", async () => {
  seed("success");
  Object.assign(globalThis, { __deepWorkTestModel: async (prompt: string) => prompt.includes("mission critic") ? '{"pass":true,"reason":"Sources support the digest"}' : prompt.includes("[research_papers]") ? "STAGE RESULT: Evidence gathered." : '{"tool":"research_papers","arguments":{"query":"AI"}}' });
  engine.tickDeepWorkQueue();
  await until(() => store.getDeepWorkMission(db, "success")?.status === "completed");
  assert.equal(store.listDeepWorkToolCalls(db, "success_s1")[0].result?.ok, true);
});

test("cancel during model generation prevents tool execution", async () => {
  seed("cancel");
  let release!: (value: string) => void;
  let started = false;
  let dispatched = 0;
  Object.assign(globalThis, { __deepWorkTestModel: () => { started = true; return new Promise<string>(resolve => { release = resolve; }); }, __deepWorkTestDispatch: async () => { dispatched++; return { ok: true }; } });
  engine.tickDeepWorkQueue();
  await until(() => started);
  engine.cancelDeepWorkMission("cancel");
  release('{"tool":"research_papers","arguments":{"query":"AI"}}');
  await until(() => !(globalThis as typeof globalThis & { __deepWorkEngine: { runnerBusy: boolean } }).__deepWorkEngine.runnerBusy);
  assert.equal(dispatched, 0);
  assert.equal(store.getDeepWorkMission(db, "cancel")?.status, "cancelled");
});

test("cancel during planning is never overwritten by queuing", async () => {
  let release!: (value: string) => void;
  Object.assign(globalThis, { __deepWorkTestModel: () => new Promise<string>(resolve => { release = resolve; }) });
  const pending = engine.createDeepWorkMissionPlan({ objective: "Research AI and prepare an article", source: "chat" });
  await until(() => Boolean(release));
  const mission = store.listDeepWorkMissions(db)[0];
  engine.cancelDeepWorkMission(mission.id);
  release("invalid");
  const result = await pending;
  assert.equal(result.mission.status, "cancelled");
});

test("retries reuse saved deliverables and receive operator guidance", async () => {
  seed("retry", "paused");
  db.prepare("UPDATE deep_work_stages SET agent = 'journalist', instruction = 'Write the requested report', status = 'failed' WHERE id = 'retry_s1'").run();
  store.updateDeepWorkMission(db, "retry", { operatorAnswer: "Use the existing saved report" });
  store.startDeepWorkToolCall(db, { id: "saved", missionId: "retry", stageId: "retry_s1", tool: "save_document", arguments: { title: "AI", content: "report" } });
  store.finishDeepWorkToolCall(db, "saved", { ok: true, data: { path: "C:\\Documents\\Jarvis\\AI.md" } });
  let duplicate = 0;
  let workerPrompts = 0;
  Object.assign(globalThis, { __deepWorkTestDispatch: async () => { duplicate++; return { ok: true }; }, __deepWorkTestModel: async (prompt: string) => {
    if (prompt.includes("mission critic")) return '{"pass":true,"reason":"Saved report meets acceptance"}';
    assert.match(prompt, /Write the requested report/);
    assert.match(prompt, /Use the existing saved report/);
    if (workerPrompts++ === 0) return '{"tool":"save_document","arguments":{"title":"AI","content":"report"}}';
    assert.match(prompt, /Already succeeded/);
    return '{"stage_result":"Existing saved report meets the requested outcome."}';
  } });
  engine.resumeDeepWorkMission("retry");
  await until(() => store.getDeepWorkMission(db, "retry")?.status === "completed");
  assert.equal(duplicate, 0);
  assert.equal(store.listDeepWorkToolCalls(db, "retry_s1").length, 1);
});

test("unavailable critic and failed tools never claim completion", async () => {
  seed("failed-tools");
  Object.assign(globalThis, { __deepWorkTestDispatch: async () => ({ ok: false, error: { code: "FAILED", message: "Tool failed", retryable: false } }), __deepWorkTestModel: async (prompt: string) => {
    if (prompt.includes("mission critic")) throw new Error("Provider unavailable");
    return prompt.includes("[research_papers]") ? "STAGE RESULT: Research succeeded." : '{"tool":"research_papers","arguments":{"query":"AI"}}';
  } });
  engine.tickDeepWorkQueue();
  await until(() => store.getDeepWorkMission(db, "failed-tools")?.status === "awaiting_input");
  assert.match(store.listDeepWorkStages(db, "failed-tools")[0].note || "", /No tool succeeded/);
});

test("mission API rejects malformed options, cross-origin and unauthorized delegation", async () => {
  const { POST } = await import("../app/api/jarvis/deep-work/route");
  for (const [body, origin, status] of [[null, "http://localhost:3000", 400], [{ objective: 5 }, "http://localhost:3000", 400], [{ objective: "Research AI", budgetMinutes: 1 }, "http://localhost:3000", 400], [{ objective: "Research AI" }, "https://evil.example", 403], [{ objective: "Open terminal", desktopControl: true }, "http://localhost:3000", 403]] as const) {
    const response = await POST(new Request("http://localhost:3000/api/jarvis/deep-work", { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify(body) }));
    assert.equal(response.status, status);
  }
});

test("SSE reconnect replays after cursor beyond 400 and releases subscriber", async () => {
  seed("stream", "paused");
  for (let i = 0; i < 550; i++) store.appendDeepWorkEvent(db, "stream", undefined, { type: "text_delta", text: String(i) });
  const { GET } = await import("../app/api/jarvis/deep-work/[id]/stream/route");
  const response = await GET(new Request("http://localhost:3000/api/jarvis/deep-work/stream/stream", { headers: { "last-event-id": "500" } }), { params: Promise.resolve({ id: "stream" }) });
  const reader = response.body!.getReader();
  const first = await reader.read();
  assert.match(new TextDecoder().decode(first.value), /id: 501/);
  await reader.cancel();
  const state = (globalThis as typeof globalThis & { __deepWorkEngine: { subscribers: Map<string, unknown> } }).__deepWorkEngine;
  assert.equal(state.subscribers.has("stream"), false);
});

test("analyst specialist policy and per-mode mission focus", async () => {
  assert.equal(policy.deepWorkToolAllowed("analyst", "exec_py", { language: "python" }), true);
  assert.equal(policy.deepWorkToolAllowed("analyst", "save_document", {}), true);
  assert.equal(policy.deepWorkToolAllowed("analyst", "manage_window", { action: "focus" }), false);
  assert.equal(policy.deepWorkToolAllowed("analyst", "manage_processes", { action: "list" }), false);
  const { deepWorkFocusForMode } = await import("../lib/server/jarvis-brain");
  assert.equal(deepWorkFocusForMode("deep_work"), "research");
  assert.equal(deepWorkFocusForMode("creative"), "journalism");
  assert.equal(deepWorkFocusForMode("system_control"), "desktop");
  assert.equal(deepWorkFocusForMode("learning"), "research");
  assert.equal(deepWorkFocusForMode("general"), "auto");
  assert.equal(deepWorkFocusForMode("quick_actions"), "auto");
});

test("planner stores analyst and parallel specialist lanes", async () => {
  Object.assign(globalThis, { __deepWorkTestModel: async (prompt: string) => {
    if (prompt.includes("DEEP WORK MISSION PLANNER")) {
      return JSON.stringify({ title: "Market sweep", missionType: "hybrid", stages: [
        { agent: "analyst", title: "Crunch the dataset", instruction: "Compute the key figures from the dataset", acceptance: "Real numbers computed", parallel: true },
        { agent: "researcher", title: "Gather context", instruction: "Research the market landscape", acceptance: "Sourced digest", parallel: true },
        { agent: "synthesist", title: "Debrief", instruction: "Compile the mission debrief", acceptance: "Debrief saved" },
      ] });
    }
    if (prompt.includes("mission critic")) return '{"pass":true,"reason":"ok"}';
    if (prompt.includes("[research_papers]") || prompt.includes("[exec_py]") || prompt.includes("[save_document]")) return '{"stage_result":"done"}';
    return '{"tool":"research_papers","arguments":{"query":"market"}}';
  } });
  const detail = await engine.createDeepWorkMissionPlan({ objective: "Analyze the market dataset and research the landscape", source: "chat" });
  assert.equal(detail.stages[0].agent, "analyst");
  assert.equal(detail.stages[0].parallel, true);
  assert.equal(detail.stages[1].parallel, true);
  assert.equal(detail.stages[2].parallel, false);
  assert.equal(detail.stages[2].agent, "synthesist");
  engine.cancelDeepWorkMission(detail.mission.id);
});

test("artifact-bound specialists are nudged to persist before finishing", async () => {
  seed("nudge");
  db.prepare("UPDATE deep_work_stages SET agent = 'journalist', instruction = 'Write the requested report', acceptance = 'A saved, self-contained document.' WHERE id = 'nudge_s1'").run();
  let nudged = 0;
  Object.assign(globalThis, {
    __deepWorkTestDispatch: async () => ({ ok: true, data: { path: "C:\\Documents\\Jarvis\\nudge.md" } }),
    __deepWorkTestModel: async (prompt: string) => {
      if (prompt.includes("mission critic")) return '{"pass":true,"reason":"saved"}';
      if (prompt.includes("[save_document]")) return '{"stage_result":"Report persisted."}';
      if (prompt.includes("[policy] A narrative alone")) { nudged++; return '{"tool":"save_document","arguments":{"title":"report","content":"body"}}'; }
      return '{"stage_result":"I have composed the report in this reply."}';
    },
  });
  engine.tickDeepWorkQueue();
  await until(() => store.getDeepWorkMission(db, "nudge")?.status === "completed");
  assert.equal(nudged, 1);
  assert.equal(store.listDeepWorkToolCalls(db, "nudge_s1").some(c => c.tool === "save_document" && c.result?.ok === true), true);
});

test("planner-marked parallel stages run as concurrent specialists", async () => {
  seed("waves");
  db.prepare("UPDATE deep_work_stages SET parallel = 1 WHERE id = 'waves_s1'").run();
  store.insertDeepWorkStages(db, [
    { id: "waves_s2", missionId: "waves", idx: 1, agent: "researcher", title: "Beta lane", instruction: "Research the beta evidence", acceptance: "Sourced beta digest", parallel: true },
    { id: "waves_s3", missionId: "waves", idx: 2, agent: "synthesist", title: "Debrief", instruction: "Compile the mission debrief", acceptance: "Debrief saved" },
  ]);
  let concurrent = 0;
  let maxConcurrent = 0;
  Object.assign(globalThis, {
    __deepWorkTestDispatch: async () => {
      concurrent++;
      maxConcurrent = Math.max(maxConcurrent, concurrent);
      await new Promise(resolve => realTimeout(resolve, 20));
      concurrent--;
      return { ok: true, data: { path: "C:\\Documents\\Jarvis\\wave.md" } };
    },
    __deepWorkTestModel: async (prompt: string) => {
      if (prompt.includes("mission critic")) return '{"pass":true,"reason":"ok"}';
      if (prompt.includes("[research_papers]")) return '{"stage_result":"lane complete"}';
      if (prompt.includes("[save_document]")) return '{"stage_result":"debrief saved"}';
      if (prompt.includes("Enforced tool names: save_document")) return '{"tool":"save_document","arguments":{"title":"debrief","content":"done"}}';
      return '{"tool":"research_papers","arguments":{"query":"x"}}';
    },
  });
  engine.tickDeepWorkQueue();
  await until(() => store.getDeepWorkMission(db, "waves")?.status === "completed");
  const stages = store.listDeepWorkStages(db, "waves");
  assert.equal(stages.filter(s => s.status === "completed").length, 3);
  assert.ok(maxConcurrent >= 2, `expected concurrent specialist lanes, observed max ${maxConcurrent}`);
});
