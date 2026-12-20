import assert from "node:assert/strict";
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

type SettlerModule = typeof import("@/lib/server/action-settler");

let settler: SettlerModule;
test("load", async () => {
  settler = await import("@/lib/server/action-settler");
});

test("settler only applies to actuation tools", () => {
  assert.equal(settler.shouldSettleAfter("real_mouse_click"), true);
  assert.equal(settler.shouldSettleAfter("uia_invoke"), true);
  assert.equal(settler.shouldSettleAfter("take_screenshot"), false);
  assert.equal(settler.shouldSettleAfter("nonsense"), false);
});

test("runSettle reports settled when the desktop fingerprint stabilizes", async () => {
  let calls = 0;
  const evidence = await settler.runSettle("real_mouse_click", async () => {
    calls += 1;
    return calls <= 2 ? `state-${calls}` : "state-2";
  }, { deferMs: 5, pollMs: 20, deadlineMs: 2000 });
  assert.equal(evidence.settled, true);
  assert.equal(evidence.tool, "real_mouse_click");
  assert.ok(evidence.observations >= 3);
  assert.ok(evidence.settledMs < 2000);
});

test("runSettle stays bounded when the desktop never stabilizes", async () => {
  let calls = 0;
  const startedAt = Date.now();
  const evidence = await settler.runSettle("uia_invoke", async () => `unstable-${(calls += 1)}`, {
    deferMs: 5,
    pollMs: 20,
    deadlineMs: 120,
  });
  assert.equal(evidence.settled, false);
  assert.ok(Date.now() - startedAt < 3000, "settle must respect its deadline");
  assert.equal(evidence.settledMs, 120);
});

test("runSettle surfaces observer failures as evidence instead of throwing", async () => {
  const evidence = await settler.runSettle("execute_command", async () => {
    throw new Error("bridge down");
  }, { deferMs: 5, pollMs: 20, deadlineMs: 1000 });
  assert.equal(evidence.settled, false);
  assert.match(String(evidence.error), /bridge down/);
});

test("settleAfterControlAction skips observation tools with null evidence", async () => {
  const evidence = await settler.settleAfterControlAction("take_screenshot");
  assert.equal(evidence, null);
});

test("settleAfterControlAction extracts the foreground title from a window list", async () => {
  const evidence = await settler.settleAfterControlAction("launch_application", {
    deferMs: 5,
    pollMs: 20,
    deadlineMs: 2000,
    observe: async () => JSON.stringify([{ title: "Notepad" }]),
  });
  assert.ok(evidence);
  assert.equal(evidence?.settled, true);
  assert.equal(evidence?.foreground, "Notepad");
});
