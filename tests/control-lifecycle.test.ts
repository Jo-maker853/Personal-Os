import assert from "node:assert/strict";
import test from "node:test";
import { createSession, invalidateSession } from "../lib/security/session";
import { actionDigest, approveControlAction, assertControlAccess, consumeControlApproval, createControlGrant, getControlGrant, hasPendingControlAction, isControlSameOrigin, recordControlAudit, revokeControlGrant, runWithControlContext, withControlRequest } from "../lib/security/control-session";
import { POST } from "../app/api/control/session/route";

test("Controller revocation invalidates pending work and approvals immediately", async () => {
  const controller = await createSession({ deviceId: "phone", role: "computer-control" });
  const grant = createControlGrant("host", "control", Date.now(), controller.session.sessionId);
  const digest = actionDigest("/api/system", { action: "type_text", text: "private draft" });
  approveControlAction(grant, digest);
  await runWithControlContext({ grantId: grant.id, sensitiveApproved: true }, async () => {
    assertControlAccess("control", true);
    await Promise.resolve();
    invalidateSession(controller.session.sessionId);
    assert.throws(() => assertControlAccess("control", true), /Select a device/);
  });
  assert.equal(consumeControlApproval(grant, digest), false);
  assert.equal(getControlGrant(grant.id), undefined);
});

test("Revoked grant references cannot consume outstanding approvals", () => {
  const grant = createControlGrant("host", "control");
  const digest = actionDigest("/api/system", { action: "press_hotkey", combo: "Enter" });
  approveControlAction(grant, digest); revokeControlGrant(grant.id);
  assert.equal(consumeControlApproval(grant, digest), false);
});

test("Approval API rejects invented proposals, binds exact arguments and permits only one execution", async () => {
  const grant = createControlGrant("host", "control");
  const headers = { cookie: `agentic_control=${grant.id}`, origin: "http://localhost", "x-control-csrf": grant.csrf, "content-type": "application/json" };
  const request = (path: string, body: unknown) => new Request(`http://localhost${path}`, { method: "POST", headers, body: JSON.stringify(body) });
  const body = { action: "type_text", text: "sensitive content not to log" };
  const digest = actionDigest("/api/system", body);
  assert.equal((await POST(request("/api/control/session", { action: "approve", digest, confirmed: true }))).status, 409);
  let executed = 0;
  const handler = withControlRequest(async () => { executed++; assertControlAccess("control", true); return Response.json({ ok: true }); }, "device");
  assert.equal((await handler(request("/api/system", body))).status, 409);
  assert.equal(hasPendingControlAction(grant, digest), true);
  assert.equal((await POST(request("/api/control/session", { action: "approve", digest, confirmed: true }))).status, 200);
  assert.equal((await handler(request("/api/system", { ...body, text: "changed target data" }))).status, 409);
  const results = await Promise.all([handler(request("/api/system", body)), handler(request("/api/system", body))]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
  assert.equal(executed, 1);
  assert.equal(JSON.stringify(grant.audit).includes(body.text), false);
  revokeControlGrant(grant.id);
});

test("Audit stays bounded and excludes arbitrary action text", () => {
  const grant = createControlGrant("host", "observe");
  for (let i = 0; i < 150; i++) recordControlAudit(grant, "action_requested", "secret=private-token");
  assert.equal(grant.audit.length, 100);
  assert.equal(grant.audit[0].action, "unknown_action");
  assert.equal(JSON.stringify(grant.audit).includes("private-token"), false);
  revokeControlGrant(grant.id);
});

test("Control grant cannot target a device the native bridge does not own", () => {
  const grant = createControlGrant("some-other-device", "control");
  runWithControlContext({ grantId: grant.id }, () => assert.throws(() => assertControlAccess("control"), /Select a device/));
  revokeControlGrant(grant.id);
});

test("same-origin consent follows the browser-facing Host when Next uses an internal request URL", () => {
  const browserRequest = new Request("http://localhost:3000/api/control/session", { headers: { host: "127.0.0.1:3100", origin: "http://127.0.0.1:3100" } });
  assert.equal(isControlSameOrigin(browserRequest), true);
  assert.equal(isControlSameOrigin(new Request(browserRequest, { headers: { host: "127.0.0.1:3100", origin: "http://evil.example" } })), false);
  assert.equal(isControlSameOrigin(new Request(browserRequest, { headers: { host: "127.0.0.1:3100" } })), false);
});
