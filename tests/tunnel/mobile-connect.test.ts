/**
 * Mobile connectivity regression tests: pairing ingress through the proxy,
 * paired-session (agentic_session) admission, claim cookie fallback on plain
 * http, and the tunnel connectivity doctor endpoint shape.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { proxy } from "../../proxy";
import { TunnelService } from "../../lib/server/tunnel-service";
import { initiatePairing, resetPairingState } from "../../lib/security/pairing";
import { createSession } from "../../lib/security/session";
import { GET as claimRouteGet } from "../../app/api/tunnel/claim/route";
import { GET as doctorRouteGet } from "../../app/api/tunnel/doctor/route";
import { POST as pairRoutePost, GET as pairRouteGet } from "../../app/api/remote/pair/route";
import { FALLBACK_REMOTE_SESSION_COOKIE_NAME, REMOTE_SESSION_COOKIE_NAME } from "../../lib/server/tunnel-crypto";

const lanHost = "192.168.1.50:3000";
const lanPeer = "192.168.1.77";

function phoneRequest(pathname: string, body: Record<string, unknown>, extra: Record<string, string> = {}) {
  return new NextRequest(`http://${lanHost}${pathname}`, {
    method: "POST",
    headers: {
      host: lanHost,
      "x-agentic-peer-address": lanPeer,
      origin: `http://${lanHost}`,
      "content-type": "application/json",
      ...extra,
    },
    body: JSON.stringify(body),
  });
}

test.after(() => {
  resetPairingState();
  TunnelService.resetInstanceForTesting();
});

test("unpaired LAN phones can reach the pairing exchange at /api/remote/pair", async () => {
  const response = await pairRoutePost(
    phoneRequest("/api/remote/pair", { action: "pair_by_pin", pin: "000000" })
  );
  // Wrong PIN (no active challenge) is a pairing-level 400, not a proxy 401:
  // the route is reachable without a session.
  assert.equal(response.status, 400);
  const data = await response.json();
  assert.match(String(data.error), /PIN/i);
});

test("proxy still blocks the gated /api/remote pairing route for unpaired devices", () => {
  const response = proxy(
    phoneRequest("/api/remote", { action: "pair_by_pin", pin: "000000" })
  );
  assert.equal(response.status, 401, "the control-plane /api/remote must stay session-gated");
});

test("pairing exchange rejects non-pairing actions and wrong methods", async () => {
  const hijack = await pairRoutePost(
    phoneRequest("/api/remote/pair", { action: "system_action", systemAction: "click_mouse" })
  );
  assert.equal(hijack.status, 400);

  const get = pairRouteGet();
  assert.equal(get.status, 405);
});

test("pair_by_pin completes end to end through the pairing route", async () => {
  resetPairingState();
  const pairing = await initiatePairing({ role: "computer-control" });
  const response = await pairRoutePost(
    phoneRequest("/api/remote/pair", {
      action: "pair_by_pin",
      pin: pairing.pin,
      deviceName: "Test Phone",
    })
  );
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.ok, true);
  assert.ok(data.sessionToken);
  assert.equal(data.role, "computer-control");

  // The response carries the app session cookie for cookie-based clients.
  const setCookie = response.headers.get("set-cookie") || "";
  assert.ok(setCookie.includes("agentic_session="), "pairing must set the app session cookie");
  assert.ok(setCookie.includes("HttpOnly"));

  // The minted session is now accepted by the proxy gate for mutating APIs.
  const admitted = proxy(
    phoneRequest("/api/work", { action: "add_task", title: "x" }, {
      authorization: `Bearer ${data.sessionToken}`,
    })
  );
  assert.equal(admitted.status, 200, "a paired session Bearer must pass the proxy gate");
});

test("proxy admits paired agentic_session Bearer for mutating LAN APIs and rejects forged tokens", async () => {
  const { token } = await createSession({ deviceId: "dev_doctor_probe", role: "routine-only" });

  const admitted = proxy(phoneRequest("/api/work", { title: "x" }, { authorization: `Bearer ${token}` }));
  assert.equal(admitted.status, 200, "valid paired session must pass the gate");

  const forged = proxy(phoneRequest("/api/work", {}, { authorization: "Bearer forged.payload.sig" }));
  assert.equal(forged.status, 401, "forged tokens must still be rejected");

  const anonymous = proxy(phoneRequest("/api/work", {}));
  assert.equal(anonymous.status, 401, "unpaired devices must stay gated");
});

test("claim over plain http emits only the fallback cookie without Secure", async () => {
  const service = TunnelService.getInstance();
  service.simulateUrlAssignment("https://cookie-lane.trycloudflare.com");
  const token = service.getActiveBootstrapUrl()!.split("token=")[1];

  const response = await claimRouteGet(
    new NextRequest(`http://${lanHost}/api/tunnel/claim?token=${token}`, {
      headers: { host: lanHost, accept: "text/html" },
    })
  );
  assert.equal(response.status, 200);

  const setCookie = response.headers.getSetCookie ? response.headers.getSetCookie() : [response.headers.get("set-cookie") || ""];
  const names = setCookie.map((c) => c.split("=")[0]);
  assert.ok(
    names.includes(FALLBACK_REMOTE_SESSION_COOKIE_NAME),
    "fallback cookie must be emitted on http origins"
  );
  assert.ok(
    !names.includes(REMOTE_SESSION_COOKIE_NAME),
    "__Host- cookie must not be emitted on http origins"
  );
  const fallback = setCookie.find((c) => c.startsWith(FALLBACK_REMOTE_SESSION_COOKIE_NAME)) || "";
  assert.ok(!fallback.toLowerCase().includes("secure"), "http fallback cookie must not be Secure");
  assert.ok(fallback.toLowerCase().includes("httponly"));
  assert.ok(fallback.toLowerCase().includes("samesite=strict"));
  service.stopSync();
});

test("doctor endpoint: loopback allowed, remote denied, admin Bearer allowed, read-only shape", async () => {
  const loopback = await doctorRouteGet(
    new NextRequest("http://127.0.0.1:3000/api/tunnel/doctor", {
      headers: { host: "127.0.0.1:3000", "x-agentic-peer-address": "127.0.0.1" },
    })
  );
  assert.equal(loopback.status, 200);
  const doctor = await loopback.json();

  assert.equal(doctor.ok, true);
  assert.equal(typeof doctor.cloudflared.found, "boolean");
  assert.ok(Array.isArray(doctor.cloudflared.hints));
  assert.ok(["STOPPED", "STARTING", "READY", "FAILED", "TERMINATING"].includes(doctor.tunnel.state));
  assert.equal(typeof doctor.config.port, "number");
  assert.equal(typeof doctor.config.localTargetReachable, "boolean");
  assert.equal(typeof doctor.config.bootstrapTokenMintable, "boolean");
  assert.equal(doctor.cookies.hostPrefixName, "__Host-AgentOS-Remote-Session");
  assert.equal(doctor.cookies.hostPrefixValid, true);
  assert.equal(doctor.cookies.secureFlags.secure, true);
  assert.equal(doctor.cookies.secureFlags.noDomainAttribute, true);
  assert.equal(doctor.cookies.insecureFallbackFlags.secure, false);
  assert.ok(Array.isArray(doctor.lan.addressCandidates));
  assert.equal(typeof doctor.whatsapp.allowlistEntries, "number");
  for (const present of Object.values<boolean>(doctor.whatsapp.envPresent)) {
    assert.equal(typeof present, "boolean");
  }

  // Read-only: no secret values may leak.
  const serialized = JSON.stringify(doctor);
  for (const secretName of ["WHATSAPP_VERIFY_TOKEN", "WHATSAPP_APP_SECRET", "WHATSAPP_ACCESS_TOKEN"]) {
    const value = (process.env[secretName] || "").trim();
    if (value) {
      assert.ok(!serialized.includes(value), `${secretName} value must never appear in doctor output`);
    }
  }

  const remote = await doctorRouteGet(
    new NextRequest(`http://${lanHost}/api/tunnel/doctor`, {
      headers: { host: lanHost, "x-agentic-peer-address": lanPeer },
    })
  );
  assert.equal(remote.status, 403, "non-loopback without a session must be denied");

  const { token } = await createSession({ deviceId: "dev_doctor_admin", role: "admin" });
  const admin = await doctorRouteGet(
    new NextRequest(`http://${lanHost}/api/tunnel/doctor`, {
      headers: { host: lanHost, "x-agentic-peer-address": lanPeer, authorization: `Bearer ${token}` },
    })
  );
  assert.equal(admin.status, 200, "admin session may run the doctor");
});
