import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

// server-only is a build-time guard package that is not installed for tests.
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

// Module graph is loaded dynamically so the server-only stub above applies.
type ObservationModule = typeof import("../lib/server/uia-observation");
type UiaElementSnapshot = import("../lib/server/uia-adapter").UiaElementSnapshot;

let observation: ObservationModule;

test.before(async () => {
  observation = await import("../lib/server/uia-observation");
});

const UIA_TTL_MS = 10 * 60_000;

function snapshot(overrides: Partial<UiaElementSnapshot> = {}): UiaElementSnapshot {
  return {
    automationId: "",
    name: "",
    type: "Pane",
    className: "Pane",
    enabled: true,
    rect: [0, 0, 100, 100],
    invoke: false,
    value: false,
    password: false,
    ...overrides,
  };
}

function codeOf(err: unknown): string {
  return (err as { code?: string }).code ?? "";
}

const NOTEPAD_DUMP = {
  window: "Notepad",
  count: 3,
  elements: [
    snapshot({ automationId: "15", name: "File", type: "MenuItem", invoke: true }),
    snapshot({ automationId: "1001", name: "Text Editor", type: "Edit", value: true }),
    snapshot({ type: "Pane" }), // identity-less: no AutomationId and no name
  ],
};

function notepadDump(counter: { calls: number }) {
  return async () => {
    counter.calls += 1;
    return NOTEPAD_DUMP;
  };
}

test("capture assigns sequential stable 1-based indices and a fresh observationId per capture", async () => {
  const counter = { calls: 0 };
  const first = await observation.captureUiaObservation("Notepad", { dump: notepadDump(counter) });
  assert.equal(counter.calls, 1, "the injected dump must be the only dump source (no PowerShell)");
  assert.equal(first.windowTitle, "Notepad");
  assert.equal(first.elementCount, 3);
  assert.deepEqual(first.elements.map((e) => e.index), [1, 2, 3]);
  assert.equal(first.elements[0].automationId, "15");
  assert.equal(first.elements[1].type, "Edit");
  assert.equal(first.elements[1].value, true);
  assert.equal(first.elements[2].automationId, "");

  const second = await observation.captureUiaObservation("Notepad", { dump: notepadDump(counter) });
  assert.equal(counter.calls, 2);
  assert.notEqual(second.observationId, first.observationId);
  assert.deepEqual(second.elements.map((e) => e.index), [1, 2, 3], "indices restart at 1 for every observation");
});

test("resolve returns the right automationId, name and observed window title", async () => {
  const captured = await observation.captureUiaObservation("Notepad", { dump: async () => NOTEPAD_DUMP });
  const target = observation.resolveUiaElement(captured.observationId, 2);
  assert.equal(target.automationId, "1001");
  assert.equal(target.name, "Text Editor");
  assert.equal(target.windowTitle, "Notepad");
  assert.equal(target.value, true);
  assert.equal(target.invoke, false);
});

test("stale observations throw UIA_OBSERVATION_STALE and are evicted", async () => {
  const captured = await observation.captureUiaObservation("Notepad", { dump: async () => NOTEPAD_DUMP, now: () => 5_000_000 });
  assert.throws(
    () => observation.resolveUiaElement(captured.observationId, 1, { now: () => 5_000_000 + UIA_TTL_MS + 1 }),
    (err: unknown) => codeOf(err) === "UIA_OBSERVATION_STALE",
  );
  // The expired session must be gone, not merely flagged stale.
  assert.throws(
    () => observation.resolveUiaElement(captured.observationId, 1, { now: () => 5_000_000 + UIA_TTL_MS + 1 }),
    (err: unknown) => codeOf(err) === "UIA_OBSERVATION_NOT_FOUND",
  );
});

test("unknown observationId throws UIA_OBSERVATION_NOT_FOUND and bad indices throw UIA_ELEMENT_NOT_FOUND", async () => {
  assert.throws(
    () => observation.resolveUiaElement("does-not-exist", 1),
    (err: unknown) => codeOf(err) === "UIA_OBSERVATION_NOT_FOUND",
  );
  const captured = await observation.captureUiaObservation("Notepad", { dump: async () => NOTEPAD_DUMP });
  for (const badIndex of [0, -1, 1.5, 99, Number.NaN]) {
    assert.throws(
      () => observation.resolveUiaElement(captured.observationId, badIndex),
      (err: unknown) => codeOf(err) === "UIA_ELEMENT_NOT_FOUND",
      `index ${badIndex} must be a typed failure`,
    );
  }
  // An observed element with neither AutomationId nor name has no actuable identity.
  assert.throws(
    () => observation.resolveUiaElement(captured.observationId, 3),
    (err: unknown) => codeOf(err) === "UIA_ELEMENT_NOT_FOUND",
  );
});

test("eviction beyond 8 observations removes the oldest session", async () => {
  // Injected monotonic clock far ahead of real time also prunes earlier tests'
  // leftovers as expired, so the eviction boundary is deterministic.
  let clock = 1e15;
  const now = () => ++clock;
  let dumpCalls = 0;
  const dump = async () => {
    dumpCalls += 1;
    return { window: `Evict ${dumpCalls}`, count: 1, elements: [snapshot({ automationId: `id-${dumpCalls}`, name: `Element ${dumpCalls}` })] };
  };

  const ids: string[] = [];
  for (let i = 0; i < 9; i += 1) {
    const captured = await observation.captureUiaObservation(`Evict ${i + 1}`, { dump, now });
    ids.push(captured.observationId);
  }
  assert.equal(dumpCalls, 9, "every capture must ride the injected dump (no PowerShell)");
  assert.throws(
    () => observation.resolveUiaElement(ids[0], 1, { now }),
    (err: unknown) => codeOf(err) === "UIA_OBSERVATION_NOT_FOUND",
    "the oldest of 9 observations must be evicted",
  );
  const secondOldest = observation.resolveUiaElement(ids[1], 1, { now });
  assert.equal(secondOldest.automationId, "id-2");
});

// --- Adapter-level index flow: typed failures only, never a script spawn. ---

test("index-based set-value refuses observed password fields and partial observation args before actuation", async () => {
  const control = await import("../lib/security/control-session");
  const adapter = await import("../lib/server/uia-adapter");
  const grant = control.createControlGrant("host", "control");
  // Clock past the eviction test's entries so this test's fresh observation is
  // the newest session and is never evicted by its leftovers.
  let adapterClock = 2e15;
  const now = () => ++adapterClock;
  try {
    const captured = await observation.captureUiaObservation("Secrets", {
      now,
      dump: async () => ({
        window: "Secrets",
        count: 1,
        elements: [snapshot({ automationId: "pwd", name: "Password", type: "Edit", value: true, password: true })],
      }),
    });

    await control.runWithControlContext({ grantId: grant.id, sensitiveApproved: true }, async () => {
      // Password observed in the dump: refused before any PowerShell runs.
      await assert.rejects(
        () => adapter.uiaSetValue({ observationId: captured.observationId, elementIndex: 1, value: "x" }),
        (err: unknown) => codeOf(err) === "PASSWORD_REFUSED",
      );
      // observationId without elementIndex: typed error, not a crash.
      await assert.rejects(
        () => adapter.uiaSetValue({ observationId: captured.observationId, value: "x" }),
        (err: unknown) => codeOf(err) === "UIA_ELEMENT_NOT_FOUND",
      );
      // Bad index on a live observation: typed error, not a crash.
      await assert.rejects(
        () => adapter.uiaSetValue({ observationId: captured.observationId, elementIndex: 42, value: "x" }),
        (err: unknown) => codeOf(err) === "UIA_ELEMENT_NOT_FOUND",
      );
    });
  } finally {
    control.revokeControlGrant(grant.id);
  }
});
