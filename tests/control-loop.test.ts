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
type ControlSessionModule = typeof import("../lib/security/control-session");
type PanicModule = typeof import("../lib/security/panic");
type BrokerModule = typeof import("../lib/server/action-broker");
type SessionSecurityModule = typeof import("../lib/security/session");

test("Emergency stop blocks every grant, session start, and actuator until authorized recovery", async () => {
  const control: ControlSessionModule = await import("../lib/security/control-session");
  const panic: PanicModule = await import("../lib/security/panic");
  const { POST: sessionPOST } = await import("../app/api/control/session/route");
  const grant = control.createControlGrant("host", "control");
  try {
    await panic.triggerGlobalLockdown("unit: emergency stop", "test-runner");
    assert.equal(panic.isSystemLockedDown(), true);
    assert.equal(control.getControlGrant(grant.id), undefined);
    assert.throws(() => control.createControlGrant("host", "control"), /Emergency stop/);
    await control.runWithControlContext({ grantId: grant.id, sensitiveApproved: true }, async () => {
      assert.throws(() => control.assertControlAccess("observe"), /Select a device/);
    });
    const startRequest = new Request("http://localhost/api/control/session", {
      method: "POST",
      headers: { origin: "http://localhost", "content-type": "application/json" },
      body: JSON.stringify({ action: "start", deviceId: "host", consent: true, scope: "observe" }),
    });
    assert.equal((await sessionPOST(startRequest)).status, 423);
    await panic.resetGlobalLockdown("test-runner");
    assert.equal(panic.isSystemLockedDown(), false);
    // The revoked grant is gone forever, but new sessions can start again.
    const revived = control.createControlGrant("host", "control");
    control.revokeControlGrant(revived.id);
  } finally {
    await panic.resetGlobalLockdown("test-runner");
    control.revokeControlGrant(grant.id);
  }
});

test("Sensitive chat proposals are digest-bound to the broker endpoint and execute exactly once", async () => {
  const control: ControlSessionModule = await import("../lib/security/control-session");
  const { approvalProposalForTool, ACTION_BROKER_ENDPOINT } = await import("../lib/server/action-broker") as BrokerModule;
  const { POST: executePOST } = await import("../app/api/control/execute/route");
  const { POST: sessionPOST } = await import("../app/api/control/session/route");
  const grant = control.createControlGrant("host", "control");
  try {
    const blockedError = new control.ControlSessionError("ACTION_CONFIRMATION_REQUIRED", "needs approval");
    const proposal = await control.runWithControlContext({ grantId: grant.id }, () =>
      approvalProposalForTool("real_keyboard_type", blockedError, { text: "hello world" }),
    );
    assert.ok(proposal);
    assert.equal(proposal.endpoint, ACTION_BROKER_ENDPOINT);
    assert.equal(proposal.digest, control.actionDigest(ACTION_BROKER_ENDPOINT, { tool: "real_keyboard_type", args: { text: "hello world" } }));

    // Proposals require an active grant in context; without one nothing is registered.
    assert.equal(approvalProposalForTool("real_keyboard_type", blockedError, { text: "no session" }), null);

    const headers = { cookie: `agentic_control=${grant.id}`, origin: "http://localhost", "x-control-csrf": grant.csrf, "content-type": "application/json" };
    const brokerRequest = (body: unknown) => new Request(`http://localhost${ACTION_BROKER_ENDPOINT}`, { method: "POST", headers, body: JSON.stringify(body) });
    const approveRequest = (digest: string) => new Request("http://localhost/api/control/session", { method: "POST", headers, body: JSON.stringify({ action: "approve", digest, confirmed: true }) });

    // Unapproved replay is held with a confirmation requirement.
    assert.equal((await executePOST(brokerRequest({ tool: proposal.tool, args: proposal.args }))).status, 409);
    // An invented digest cannot be approved.
    assert.equal((await sessionPOST(approveRequest("0".repeat(64)))).status, 409);
    assert.equal((await sessionPOST(approveRequest(proposal.digest))).status, 200);
    // A tampered body cannot ride the approval.
    assert.equal((await executePOST(brokerRequest({ tool: proposal.tool, args: { text: "tampered" } }))).status, 409);
    // The exact body passes the security wrapper once; the empty command is
    // rejected by the bridge itself, so nothing actuates. The receipt is spent.
    const shellDigest = control.actionDigest(ACTION_BROKER_ENDPOINT, { tool: "execute_command", args: { command: "" } });
    assert.equal((await executePOST(brokerRequest({ tool: "execute_command", args: { command: "" } }))).status, 409);
    assert.equal((await sessionPOST(approveRequest(shellDigest))).status, 200);
    const first = await executePOST(brokerRequest({ tool: "execute_command", args: { command: "" } }));
    assert.equal(first.status, 500);
    const replay = await executePOST(brokerRequest({ tool: "execute_command", args: { command: "" } }));
    assert.equal(replay.status, 409);

    // Pending registration needs a live grant even with a digest in hand.
    const orphan = await control.runWithControlContext({}, () => control.registerPendingControlAction(control.actionDigest(ACTION_BROKER_ENDPOINT, { tool: "execute_command", args: { command: "x" } })));
    assert.equal(orphan, false);
  } finally {
    control.revokeControlGrant(grant.id);
  }
});

test("Remote actuation enforces the capability matrix and never accepts body tokens", async () => {
  const sessionSecurity: SessionSecurityModule = await import("../lib/security/session");
  const { POST: remotePOST } = await import("../app/api/remote/route");
  const routine = await sessionSecurity.createSession({ deviceId: "phone-routine", role: "routine-only" });
  const viewer = await sessionSecurity.createSession({ deviceId: "phone-view", role: "read-only" });
  const request = (token: string, csrfToken: string, body: unknown) =>
    new Request("http://localhost:3000/api/remote", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}`, "x-csrf-token": csrfToken },
      body: JSON.stringify(body),
    }) as unknown as Parameters<typeof remotePOST>[0];

  // routine-only phones cannot click, type, launch, or manage windows.
  const deniedClick = await remotePOST(request(routine.token, routine.csrfToken, { action: "system_action", systemAction: "click_mouse", x: 10, y: 10 }));
  assert.equal(deniedClick.status, 403);
  const deniedWindow = await remotePOST(request(routine.token, routine.csrfToken, { action: "device_action", systemAction: "manage_window", windowAction: "close" }));
  assert.equal(deniedWindow.status, 403);
  // read-only phones cannot type either.
  const deniedType = await remotePOST(request(viewer.token, viewer.csrfToken, { action: "system_action", systemAction: "type_text", text: "no" }));
  assert.equal(deniedType.status, 403);
  // A token in the body is not authentication.
  const bodyToken = await remotePOST(new Request("http://localhost:3000/api/remote", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "system_action", systemAction: "click_mouse", sessionToken: routine.token }),
  }));
  assert.equal(bodyToken.status, 401);
  // Unknown actions are rejected outright.
  const unknown = await remotePOST(request(routine.token, routine.csrfToken, { action: "system_action", systemAction: "format_disk" }));
  assert.equal(unknown.status, 400);
});

test("The Operations panic switch runs the real lockdown transaction and guards recovery", async () => {
  const panic: PanicModule = await import("../lib/security/panic");
  const { POST: panicPOST } = await import("../app/api/operations/panic/route");
  const request = (body: unknown, origin?: string) =>
    new Request("http://localhost:3000/api/operations/panic", {
      method: "POST",
      headers: { "content-type": "application/json", ...(origin ? { origin } : {}) },
      body: JSON.stringify(body),
    }) as unknown as Parameters<typeof panicPOST>[0];

  assert.equal((await panicPOST(request({ reason: "no origin" }))).status, 403);
  try {
    const engaged = await panicPOST(request({ reason: "unit: canonical panic" }, "http://localhost:3000"));
    assert.equal(engaged.status, 200);
    assert.equal(panic.isSystemLockedDown(), true);
    const reset = await panicPOST(request({ action: "RESET" }, "http://localhost:3000"));
    assert.equal(reset.status, 200);
    assert.equal(panic.isSystemLockedDown(), false);
  } finally {
    await panic.resetGlobalLockdown("test-runner");
  }
});
