import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerHooks } from "node:module";
import test from "node:test";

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

type MirrorModule = typeof import("@/lib/server/governance-mirror");
type RuntimeDbModule = typeof import("@/src/runtime/db");

let mirror: MirrorModule;
let runtimeDb: RuntimeDbModule;
let dbPath: string;
let cleanup: () => void;

test("load", async () => {
  mirror = await import("@/lib/server/governance-mirror");
  runtimeDb = await import("@/src/runtime/db");
  const dir = mkdtempSync(join(tmpdir(), "gov-mirror-"));
  dbPath = join(dir, "governance-runtime.sqlite");
  cleanup = () => {
    try {
      mirror.resetGovernanceMirrorForTests(":memory:");
    } catch {}
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {}
  };
  mirror.resetGovernanceMirrorForTests(dbPath);
});

test("a mission becomes a governed job with fenced step events", async () => {
  mirror.mirrorMissionCreated({ id: "dwm_test1", title: "Research fusion budgets", budgetMinutes: 30 });
  mirror.mirrorToolCallStarted({
    id: "call_1",
    missionId: "dwm_test1",
    tool: "web_search",
    arguments: { query: "SECRET_MARKER_QUERY" },
  });
  mirror.mirrorToolCallFinished({
    id: "call_1",
    missionId: "dwm_test1",
    tool: "web_search",
    ok: true,
    compactResult: JSON.stringify({ ok: true, text: "SECRET_MARKER_RESULT" }),
  });
  mirror.mirrorMissionStatus({ id: "dwm_test1", title: "Research fusion budgets", status: "completed", elapsedMs: 5000 });

  const timeline = mirror.getGovernanceTimeline("dwm_test1");
  assert.equal(timeline.found, true);
  assert.equal(timeline.status, "Succeeded");
  assert.equal(timeline.toolCalls, 1);
  assert.equal(timeline.evidenceCount, 1);
  const types = timeline.events.map((event) => event.type);
  assert.deepEqual(types, ["JobCreated", "StepProposed", "StepActionExecuting", "StepCompleted", "JobSucceeded"]);
});

test("the governance ledger stores digests only — never raw arguments or results", () => {
  const db = new runtimeDb.RuntimeDatabase(dbPath);
  const rows = db.prepare<{ event_type: string; payload: string; metadata: string }>(
    "SELECT event_type, payload, metadata FROM job_ledger",
  ).all();
  assert.ok(rows.length >= 5);
  const blob = rows.map((row) => `${row.payload}\n${row.metadata}`).join("\n");
  assert.ok(!blob.includes("SECRET_MARKER_QUERY"), "raw arguments leaked into the governance ledger");
  assert.ok(!blob.includes("SECRET_MARKER_RESULT"), "raw results leaked into the governance ledger");
  const executing = rows.find((row) => row.event_type === "StepActionExecuting");
  assert.ok(executing, "StepActionExecuting event must exist");
  assert.match(executing.payload, /"digest":"[a-f0-9]{64}"/);
  db.close();
});

test("failed tool calls settle as StepFailed", () => {
  mirror.mirrorToolCallStarted({ id: "call_2", missionId: "dwm_test1", tool: "save_document", arguments: { title: "x" } });
  mirror.mirrorToolCallFinished({ id: "call_2", missionId: "dwm_test1", tool: "save_document", ok: false, compactResult: "{}", error: "disk full" });
  const timeline = mirror.getGovernanceTimeline("dwm_test1");
  assert.equal(timeline.failedToolCalls, 1);
  assert.equal(timeline.status, "Succeeded", "terminal status was already committed before the late failed call");
  assert.ok(timeline.events.some((event) => event.type === "StepFailed"));
});

test("the mirror rehydrates across a simulated restart and keeps appending", async () => {
  // Simulate a restart: drop every cached fence/aggregate; the next writes
  // must rehydrate from the ledger and commit under a re-acquired lease.
  mirror.resetGovernanceMirrorForTests(dbPath);
  mirror.mirrorMissionCreated({ id: "dwm_test2", title: "Recovery probe" });
  mirror.mirrorToolCallStarted({ id: "call_r1", missionId: "dwm_test2", tool: "open_url", arguments: { url: "https://example.com" } });
  mirror.mirrorToolCallFinished({ id: "call_r1", missionId: "dwm_test2", tool: "open_url", ok: true, compactResult: "{}" });
  const timeline = mirror.getGovernanceTimeline("dwm_test2");
  assert.equal(timeline.found, true);
  assert.equal(timeline.toolCalls, 1);
});

test("listGovernedJobs returns both missions newest first", () => {
  const jobs = mirror.listGovernedJobs(10);
  assert.ok(jobs.length >= 2);
  assert.ok(jobs.every((job) => job.jobId.startsWith("job_dwm_")));
  assert.ok(jobs[0].lastAt >= jobs[jobs.length - 1].lastAt);
});

test("mirror functions never throw even when the runtime is unavailable", async () => {
  mirror.resetGovernanceMirrorForTests(join(tmpdir(), "gov-mirror-invalid-\0bad"));
  // Construction fails on an invalid path → mirror becomes inert, calls no-op.
  mirror.mirrorMissionCreated({ id: "dwm_broken", title: "x" });
  mirror.mirrorToolCallStarted({ id: "c", missionId: "dwm_broken", tool: "t", arguments: {} });
  const timeline = mirror.getGovernanceTimeline("dwm_broken");
  assert.equal(timeline.found, false);
  cleanup();
});
