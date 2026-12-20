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

test("Computer Use Sandbox - Session store & 20-turn safety limit", async () => {
  const {
    getOrCreateSession,
    resetSession,
  } = await import("../lib/server/computer-use-sandbox");

  const testSessionId = `test_session_${Date.now()}`;
  const session1 = getOrCreateSession(testSessionId);
  assert.equal(session1.id, testSessionId);
  assert.equal(session1.turnCount, 0);
  assert.equal(session1.variables.size, 0);

  // Simulate turns and variable store
  session1.turnCount = 19;
  session1.variables.set("alpha", "42");

  // Retrieve same session
  const session2 = getOrCreateSession(testSessionId);
  assert.equal(session2.turnCount, 19);
  assert.equal(session2.variables.get("alpha"), "42");

  // Reset session
  resetSession(testSessionId);
  const sessionAfterReset = getOrCreateSession(testSessionId);
  assert.equal(sessionAfterReset.turnCount, 0);
  assert.equal(sessionAfterReset.variables.size, 0);
});

test("Computer Use Sandbox - Destructive command detection", async () => {
  const { isBlockedCommand } = await import("../lib/server/computer-use-sandbox");

  // Destructive commands must be blocked
  assert.ok(isBlockedCommand("rm -rf /"));
  assert.ok(isBlockedCommand("remove-item -recurse -force C:\\"));
  assert.ok(isBlockedCommand("format C:"));
  assert.ok(isBlockedCommand("reg delete HKLM\\Software"));
  assert.ok(isBlockedCommand("taskkill /f /im wininit.exe"));
  assert.ok(isBlockedCommand("shutdown /s /t 0"));

  // Safe commands must be allowed
  assert.equal(isBlockedCommand("Get-Process"), null);
  assert.equal(isBlockedCommand("import pyautogui\nprint('hello')"), null);
  assert.equal(isBlockedCommand("Get-ChildItem -Path ."), null);
  assert.equal(isBlockedCommand("print(1 + 2)"), null);
});

test("Computer Use Sandbox - executeInSandbox blocks dangerous commands safely", async () => {
  const { executeInSandbox } = await import("../lib/server/computer-use-sandbox");

  await assert.rejects(
    async () => {
      await executeInSandbox({
        code: "Remove-Item -Recurse -Force C:\\",
        language: "powershell",
        sessionId: "test_blocked_session",
      });
    },
    /Execution blocked by security guardrails/
  );
});

test("Computer Use Sandbox - executeInSandbox respects 20-turn limit", async () => {
  const { executeInSandbox, getOrCreateSession } = await import("../lib/server/computer-use-sandbox");

  const turnTestSessionId = `turn_limit_${Date.now()}`;
  const session = getOrCreateSession(turnTestSessionId);
  session.turnCount = 20; // At max turns

  await assert.rejects(
    async () => {
      await executeInSandbox({
        code: "print('should be blocked by turn limit')",
        language: "python",
        sessionId: turnTestSessionId,
      });
    },
    /20-turn limit/
  );
});

test("Computer Use Sandbox - Structured Computer Call dispatch", async () => {
  const { executeComputerCall } = await import("../lib/server/computer-use-sandbox");

  // Dispatch a batch with wait actions
  const res = await executeComputerCall({
    call_id: "test_call_001",
    actions: [
      { type: "wait", delayMs: 10 },
      { type: "wait", delayMs: 20 },
    ],
  });

  assert.equal(res.type, "computer_call_output");
  assert.equal(res.call_id, "test_call_001");
  assert.ok(res.output);
});

test("Computer Use Sandbox - Window Control action handler", async () => {
  const { executeWindowControl } = await import("../lib/server/computer-use-sandbox");

  await assert.rejects(() => executeWindowControl("list"), /Select a device|session/i);
});

test("Computer Use Types contracts check", async () => {
  const { CUA_ACTION_TYPES } = await import("../lib/computer-use-types");
  assert.ok(CUA_ACTION_TYPES.includes("click"));
  assert.ok(CUA_ACTION_TYPES.includes("double_click"));
  assert.ok(CUA_ACTION_TYPES.includes("triple_click"));
  assert.ok(CUA_ACTION_TYPES.includes("drag"));
  assert.ok(CUA_ACTION_TYPES.includes("move"));
  assert.ok(CUA_ACTION_TYPES.includes("type"));
  assert.ok(CUA_ACTION_TYPES.includes("keypress"));
  assert.ok(CUA_ACTION_TYPES.includes("screenshot"));
  assert.ok(CUA_ACTION_TYPES.includes("wait"));
});
