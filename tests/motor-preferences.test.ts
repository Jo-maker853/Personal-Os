import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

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

import {
  defaultMotorPreferences,
  msPerKeystroke,
  normalizeMotorPreferences,
} from "../lib/motor-preferences";
import {
  planCursorPath,
  planScrollNotches,
  planTypingChunks,
  totalDelayMs,
} from "../lib/motor-math";

const SCREEN = { width: 1920, height: 1080 };

// Deterministic RNG so jitter-bearing plans assert exactly.
function seeded(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

test("normalizeMotorPreferences falls back to defaults on garbage", () => {
  assert.deepEqual(normalizeMotorPreferences(null), defaultMotorPreferences);
  assert.deepEqual(normalizeMotorPreferences("nonsense"), defaultMotorPreferences);
  assert.deepEqual(normalizeMotorPreferences([1, 2, 3]), defaultMotorPreferences);
});

test("normalizeMotorPreferences clamps out-of-range values", () => {
  const prefs = normalizeMotorPreferences({
    motionProfile: "teleport", // invalid profile -> default
    moveSpeed: 99,
    preClickDelayMs: -50,
    doubleClickGapMs: 1,
    scrollNotches: 100,
    scrollStepDelayMs: 0,
    typingWpm: 99999,
    paceGapMs: 99999,
    dragSpeed: 0,
  });
  assert.equal(prefs.motionProfile, defaultMotorPreferences.motionProfile);
  assert.equal(prefs.moveSpeed, 10);
  assert.equal(prefs.preClickDelayMs, 0);
  assert.equal(prefs.doubleClickGapMs, 60);
  assert.equal(prefs.scrollNotches, 12);
  assert.equal(prefs.scrollStepDelayMs, 5);
  assert.equal(prefs.typingWpm, 1400);
  assert.equal(prefs.paceGapMs, 2000);
  assert.equal(prefs.dragSpeed, 1);
});

test("normalizeMotorPreferences keeps booleans strict", () => {
  const on = normalizeMotorPreferences({ smoothScroll: true, naturalTyping: true });
  assert.equal(on.smoothScroll, true);
  assert.equal(on.naturalTyping, true);
  const off = normalizeMotorPreferences({ smoothScroll: "yes", naturalTyping: 1 });
  assert.equal(off.smoothScroll, false);
  assert.equal(off.naturalTyping, false);
});

test("msPerKeystroke derives cadence from WPM", () => {
  assert.equal(msPerKeystroke(600), 20);
  assert.equal(msPerKeystroke(1200), 10);
  assert.equal(msPerKeystroke(1), 12000); // honest math at absurdly low WPM
});

test("planCursorPath instant is a single exact waypoint", () => {
  const path = planCursorPath({ fromX: 100, fromY: 100, toX: 900, toY: 900, profile: "instant", moveSpeed: 5, screen: SCREEN });
  assert.equal(path.length, 1);
  assert.deepEqual(path[0], { x: 900, y: 900, delayMs: 0 });
});

test("planCursorPath human ends exactly on target and stays in bounds", () => {
  const rand = seeded(42);
  const path = planCursorPath({ fromX: 50, fromY: 50, toX: 950, toY: 850, profile: "human", moveSpeed: 6, screen: SCREEN, rand });
  assert.ok(path.length > 3, `expected a multi-step path, got ${path.length}`);
  const last = path[path.length - 1];
  assert.deepEqual({ x: last.x, y: last.y }, { x: 950, y: 850 });
  for (const w of path) {
    assert.ok(w.x >= 0 && w.x <= 1000 && w.y >= 0 && w.y <= 1000, `waypoint out of bounds: ${w.x},${w.y}`);
    assert.ok(w.delayMs >= 0);
  }
  assert.ok(totalDelayMs(path) > 0, "human path must take measurable time");
});

test("planCursorPath smooth glides without overshoot jitter", () => {
  const path = planCursorPath({ fromX: 0, fromY: 0, toX: 1000, toY: 0, profile: "smooth", moveSpeed: 5, screen: SCREEN, rand: seeded(7) });
  assert.ok(path.length >= 2);
  const xs = path.map((w) => w.x);
  assert.deepEqual(xs, [...xs].sort((a, b) => a - b), "smooth path must move monotonically along x");
});

test("planCursorPath slower speed takes longer than fast speed", () => {
  const slow = planCursorPath({ fromX: 0, fromY: 0, toX: 0, toY: 1000, profile: "human", moveSpeed: 1, screen: SCREEN, rand: seeded(3) });
  const fast = planCursorPath({ fromX: 0, fromY: 0, toX: 0, toY: 1000, profile: "human", moveSpeed: 10, screen: SCREEN, rand: seeded(3) });
  assert.ok(totalDelayMs(slow) > totalDelayMs(fast) * 2, `slow ${totalDelayMs(slow)}ms should far exceed fast ${totalDelayMs(fast)}ms`);
});

test("planCursorPath same-point travel is a no-op", () => {
  const path = planCursorPath({ fromX: 500, fromY: 500, toX: 500, toY: 500, profile: "human", moveSpeed: 5, screen: SCREEN });
  assert.equal(path.length, 1);
  assert.deepEqual(path[0], { x: 500, y: 500, delayMs: 0 });
});

test("planCursorPath is deterministic under a seeded RNG", () => {
  const a = planCursorPath({ fromX: 10, fromY: 10, toX: 900, toY: 700, profile: "human", moveSpeed: 4, screen: SCREEN, rand: seeded(11) });
  const b = planCursorPath({ fromX: 10, fromY: 10, toX: 900, toY: 700, profile: "human", moveSpeed: 4, screen: SCREEN, rand: seeded(11) });
  assert.deepEqual(a, b);
});

test("planScrollNotches maps 120 units per notch with the ±12 cap", () => {
  assert.deepEqual(planScrollNotches({ dyNorm: 360, prefs: { smoothScroll: false, scrollStepDelayMs: 24 } }), [{ notches: 3, delayMs: 0 }]);
  assert.deepEqual(planScrollNotches({ dyNorm: -240, prefs: { smoothScroll: false, scrollStepDelayMs: 24 } }), [{ notches: -2, delayMs: 0 }]);
  assert.deepEqual(planScrollNotches({ dyNorm: 5000, prefs: { smoothScroll: false, scrollStepDelayMs: 24 } }), [{ notches: 12, delayMs: 0 }]);
  assert.deepEqual(planScrollNotches({ dyNorm: 0, prefs: { smoothScroll: false, scrollStepDelayMs: 24 } }), []);
});

test("planScrollNotches smooth mode ticks one notch at a time", () => {
  const steps = planScrollNotches({ dyNorm: 360, prefs: { smoothScroll: true, scrollStepDelayMs: 24 } });
  assert.equal(steps.length, 3);
  assert.deepEqual(steps, [
    { notches: 1, delayMs: 24 },
    { notches: 1, delayMs: 24 },
    { notches: 1, delayMs: 24 },
  ]);
  const up = planScrollNotches({ dyNorm: -240, prefs: { smoothScroll: true, scrollStepDelayMs: 10 } });
  assert.deepEqual(up, [
    { notches: -1, delayMs: 10 },
    { notches: -1, delayMs: 10 },
  ]);
});

test("planScrollNotches defaultNotches applies only to zero deltas", () => {
  const fallback = planScrollNotches({ dyNorm: 0, defaultNotches: 5, prefs: { smoothScroll: false, scrollStepDelayMs: 24 } });
  assert.deepEqual(fallback, [{ notches: 5, delayMs: 0 }]);
  const explicit = planScrollNotches({ dyNorm: 120, defaultNotches: 5, prefs: { smoothScroll: false, scrollStepDelayMs: 24 } });
  assert.deepEqual(explicit, [{ notches: 1, delayMs: 0 }]);
});

test("planTypingChunks natural mode preserves text exactly", () => {
  const text = "Jarvis, warm up the reactor and open the pod bay doors!";
  const chunks = planTypingChunks({ text, wpm: 600, natural: true, rand: seeded(5) });
  assert.ok(chunks.length > 1);
  assert.equal(chunks.map((c) => c.chunk).join(""), text, "chunked typing must not drop or reorder characters");
  const final = chunks[chunks.length - 1];
  assert.equal(final.delayMs, 0, "no trailing delay after the last chunk");
  for (const c of chunks.slice(0, -1)) assert.ok(c.delayMs >= 8);
});

test("planTypingChunks instant mode is a single dump", () => {
  const chunks = planTypingChunks({ text: "hello world", wpm: 600, natural: false });
  assert.deepEqual(chunks, [{ chunk: "hello world", delayMs: 0 }]);
  assert.deepEqual(planTypingChunks({ text: "", wpm: 600, natural: true }), []);
});

test("planTypingChunks higher WPM types faster on average", () => {
  const text = "a".repeat(120);
  const slow = totalDelayMs(planTypingChunks({ text, wpm: 120, natural: true, rand: seeded(9) }));
  const fast = totalDelayMs(planTypingChunks({ text, wpm: 1200, natural: true, rand: seeded(9) }));
  assert.ok(slow > fast, `120 WPM (${slow}ms) must be slower than 1200 WPM (${fast}ms)`);
});

test("motor preference store persists, reloads, and repairs corruption", async () => {
  // Dynamic import: the server-only stub above must be registered first.
  const { getMotorPreferences, resetMotorPreferences, resetMotorPreferencesCache, saveMotorPreferences } = await import("../lib/server/motor-preferences");
  const dir = mkdtempSync(path.join(tmpdir(), "motor-prefs-test-"));
  process.env.CONTROL_CENTER_DATA_DIR = dir;
  resetMotorPreferencesCache();
  try {
    const saved = saveMotorPreferences({ motionProfile: "smooth", moveSpeed: 3, paceGapMs: 800 });
    assert.equal(saved.motionProfile, "smooth");
    assert.equal(saved.moveSpeed, 3);
    assert.equal(saved.paceGapMs, 800);

    resetMotorPreferencesCache();
    const reloaded = getMotorPreferences();
    assert.equal(reloaded.motionProfile, "smooth");
    assert.equal(reloaded.moveSpeed, 3);

    // Corrupt the store: next read must fall back to defaults, not throw.
    writeFileSync(path.join(dir, "motor-preferences.json"), "{not json", "utf8");
    resetMotorPreferencesCache();
    assert.deepEqual(getMotorPreferences(), defaultMotorPreferences);

    // Reset persists the factory defaults.
    const reset = resetMotorPreferences();
    assert.deepEqual(reset, defaultMotorPreferences);
    assert.match(readFileSync(path.join(dir, "motor-preferences.json"), "utf8"), /"motionProfile"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.CONTROL_CENTER_DATA_DIR;
    resetMotorPreferencesCache();
  }
});