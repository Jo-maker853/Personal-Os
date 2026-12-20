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
type GovernorModule = typeof import("../lib/server/runtime-governor");
type ControlSessionModule = typeof import("../lib/security/control-session");

let governor: GovernorModule;
let control: ControlSessionModule;
test.before(async () => {
  governor = await import("../lib/server/runtime-governor");
  control = await import("../lib/security/control-session");
});

test("destructive shell payloads are rejected by the runtime critic", () => {
  const rmrf = governor.governControlAction("execute_command", { command: "rm -rf C:\\" });
  assert.equal(rmrf.allowed, false);
  assert.equal(rmrf.code, "GOVERNANCE_CRITIC_VIOLATION");
  assert.match(rmrf.reason, /destructive/i);

  const format = governor.governControlAction("execute_command", { command: "format d:" });
  assert.equal(format.allowed, false);
  assert.equal(format.code, "GOVERNANCE_CRITIC_VIOLATION");

  const rmdir = governor.governControlAction("execute_command", { command: "rmdir /s /q c:\\users" });
  assert.equal(rmdir.allowed, false);
  assert.equal(rmdir.code, "GOVERNANCE_CRITIC_VIOLATION");
});

test("path traversal and sandbox escape arguments are rejected by the capability broker", () => {
  const traversal = governor.governControlAction("execute_command", { command: "type", path: "../../etc/passwd" });
  assert.equal(traversal.allowed, false);
  assert.equal(traversal.code, "GOVERNANCE_CAPABILITY_DENIED");
  assert.match(traversal.reason, /traversal/i);

  const escape = governor.governControlAction("execute_command", { path: "C:\\Windows\\System32" });
  assert.equal(escape.allowed, false);
  assert.equal(escape.code, "GOVERNANCE_CAPABILITY_DENIED");
  assert.match(escape.reason, /sandbox/i);
});

test("benign device actions pass governance", () => {
  const url = governor.governControlAction("open_url", { url: "https://example.com" });
  assert.equal(url.allowed, true);
  assert.equal(url.code, undefined);
  assert.equal(url.governor_unavailable, undefined);

  const click = governor.governControlAction("real_mouse_click", { xNorm: 500, yNorm: 500, button: "left" });
  assert.equal(click.allowed, true);

  const shell = governor.governControlAction("execute_command", { command: "git status" });
  assert.equal(shell.allowed, true);
});

test("ungranted capability scopes are denied least-privilege for unmapped tools", () => {
  const denied = governor.governControlAction("delete_files", { path: "notes.txt" });
  assert.equal(denied.allowed, false);
  assert.equal(denied.code, "GOVERNANCE_CAPABILITY_DENIED");
  assert.match(denied.reason, /fs:write/);
});

test("an unavailable governor fails open with an explicit flag", () => {
  const decision = governor.evaluateWithGovernor(null, "execute_command", { command: "dir" });
  assert.equal(decision.allowed, true);
  assert.equal(decision.governor_unavailable, true);
  assert.equal(decision.code, undefined);
});

test("the execute route rejects governance violations only after the approval digest is consumed", async () => {
  const { POST: executePOST } = await import("../app/api/control/execute/route");
  const grant = control.createControlGrant("host", "control");
  try {
    const body = { tool: "execute_command", args: { command: "format d:" } };
    const digest = control.actionDigest("/api/control/execute", body);
    const headers = { cookie: `agentic_control=${grant.id}`, origin: "http://localhost", "x-control-csrf": grant.csrf, "content-type": "application/json" };
    const brokerRequest = () => new Request("http://localhost/api/control/execute", { method: "POST", headers, body: JSON.stringify(body) });

    // Unapproved replay is still held by the digest flow, untouched by the governor.
    assert.equal((await executePOST(brokerRequest())).status, 409);

    control.approveControlAction(grant, digest);
    const governed = await executePOST(brokerRequest());
    assert.equal(governed.status, 403);
    const payload = await governed.json() as { ok: boolean; code?: string; error?: string };
    assert.equal(payload.ok, false);
    assert.equal(payload.code, "GOVERNANCE_CRITIC_VIOLATION");
    assert.match(payload.error || "", /Governance rejected/i);
  } finally {
    control.revokeControlGrant(grant.id);
  }
});
