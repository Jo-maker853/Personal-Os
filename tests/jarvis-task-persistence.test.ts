import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";

// Durable Jarvis background tasks: the in-memory engine writes a SQLite shadow
// so crash recovery and post-restart SSE replay stay truthful. Uses an isolated
// temp-directory database injected through the "@/lib/server/database" shim.
const fixtures: Record<string, string> = {
  "server-only": "module.exports = {};",
  "@/lib/server/database": "module.exports = { getDatabase: () => globalThis.__jarvisTaskTestDatabase };",
  "@/lib/server/jarvis-agent": `module.exports = {
    runAgentTurn: async ({ emit }) => {
      emit({ type: "step", index: 1, label: "fixture step" });
      emit({ type: "tool_start", tool: "echo", label: "Echo" });
      return { conversationId: "conv_fixture", finalText: "fixture complete", steps: 2, cancelled: false };
    },
  };`,
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (fixtures[specifier]) return { url: `data:text/javascript,jarvis-task-fixture-${encodeURIComponent(specifier)}`, shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    const key = Object.keys(fixtures).find(key => url === `data:text/javascript,jarvis-task-fixture-${encodeURIComponent(key)}`);
    if (key) return { format: "commonjs", source: fixtures[key], shortCircuit: true };
    return nextLoad(url, context);
  },
});

let store: typeof import("../lib/server/jarvis-task-store");
let engine: typeof import("../lib/server/jarvis-task-engine");
let db: DatabaseSync;
let tempDirectory: string;
const realTimeout = setTimeout;

async function until(predicate: () => boolean) {
  const deadline = Date.now() + 5000;
  while (!predicate() && Date.now() < deadline) {
    await new Promise(resolve => realTimeout(resolve, 10));
  }
  assert.ok(predicate(), "Task did not reach the expected state within 5 seconds");
}

test.before(async () => {
  store = await import("../lib/server/jarvis-task-store");
  engine = await import("../lib/server/jarvis-task-engine");
});

test.beforeEach(() => {
  tempDirectory = mkdtempSync(path.join(tmpdir(), "jarvis-task-persistence-"));
  db = store.initializeJarvisTaskStore(new DatabaseSync(path.join(tempDirectory, "jarvis-tasks.sqlite")));
  Object.assign(globalThis, { __jarvisTaskTestDatabase: db });
});

test.afterEach(() => {
  try { db?.close(); } catch { /* already closed by a storage-failure test */ }
  rmSync(tempDirectory, { recursive: true, force: true });
});

test("enqueue persists a durable row and appended events survive", async () => {
  const record = engine.enqueueJarvisTask({ message: "Summarize the weekly inbox", source: "api" });
  await until(() => engine.getJarvisTask(record.id)?.status === "completed");

  const row = db.prepare("SELECT * FROM jarvis_tasks WHERE id = ?").get(record.id) as
    { id: string; prompt: string; status: string; created_at: string; finished_at: string | null; error: string | null };
  assert.ok(row, "task row was persisted");
  assert.equal(row.prompt, "Summarize the weekly inbox");
  assert.equal(row.status, "completed");
  assert.ok(row.created_at);
  assert.ok(row.finished_at, "terminal tasks record finished_at");

  const durable = store.listJarvisTaskEvents(db, record.id);
  const memory = engine.getJarvisTask(record.id)!.events;
  assert.equal(durable.length, memory.length, "every event reached the shadow store");
  assert.deepEqual(durable.map(entry => entry.seq), memory.map(entry => entry.seq));
  assert.ok(durable.some(entry => entry.event.type === "tool_start"), "agent tool events are durable");
  assert.equal(durable.at(-1)?.event.type, "task_status");
});

test("database replay returns events in seq order past a cursor", async () => {
  const record = engine.enqueueJarvisTask({ message: "Replay ordering check", source: "api" });
  await until(() => engine.getJarvisTask(record.id)?.status === "completed");

  const full = store.listJarvisTaskEvents(db, record.id);
  assert.ok(full.length >= 3, "expected a multi-event task");
  const cursor = full[Math.floor(full.length / 2)].seq;

  const replay = store.listJarvisTaskEvents(db, record.id, cursor);
  assert.ok(replay.length >= 1);
  assert.ok(replay.every(entry => entry.seq > cursor), "replay respects the since cursor");
  assert.deepEqual(
    replay.map(entry => entry.seq),
    replay.map(entry => entry.seq).slice().sort((a, b) => a - b),
    "replayed seqs are ascending",
  );
});

test("boot recovery flips stuck queued/running rows to failed with server_restart", () => {
  const now = new Date().toISOString();
  store.insertJarvisTask(db, { id: "t-queued", prompt: "queued work", status: "queued", createdAt: now });
  store.insertJarvisTask(db, { id: "t-running", prompt: "running work", status: "running", createdAt: now });
  store.insertJarvisTask(db, { id: "t-done", prompt: "finished work", status: "completed", createdAt: now });

  assert.equal(store.ensureJarvisTaskBootRecovery(db), 2, "only queued/running rows flip");

  const queued = store.getJarvisTaskRow(db, "t-queued")!;
  const running = store.getJarvisTaskRow(db, "t-running")!;
  const done = store.getJarvisTaskRow(db, "t-done")!;
  assert.equal(queued.status, "failed");
  assert.equal(queued.error, "server_restart");
  assert.ok(queued.finishedAt, "recovered rows get a finish time");
  assert.equal(running.status, "failed");
  assert.equal(running.error, "server_restart");
  assert.equal(done.status, "completed");
  assert.equal(done.error, undefined);
  assert.equal(store.ensureJarvisTaskBootRecovery(db), 0, "recovery is idempotent");
});

test("storage failures never break the live queue", async () => {
  const broken = new DatabaseSync(path.join(tempDirectory, "broken.sqlite"));
  broken.close();
  Object.assign(globalThis, { __jarvisTaskTestDatabase: broken });

  const record = engine.enqueueJarvisTask({ message: "Runs despite a dead shadow store", source: "api" });
  await until(() => engine.getJarvisTask(record.id)?.status === "completed");
  assert.equal(engine.getJarvisTask(record.id)?.status, "completed");
  assert.ok(engine.getJarvisTask(record.id)!.events.length >= 3, "in-memory event flow is untouched");
});
