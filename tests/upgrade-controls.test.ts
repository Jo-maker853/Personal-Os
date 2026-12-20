import assert from "node:assert/strict";
import test from "node:test";
import { actionDigest, approveControlAction, assertControlAccess, consumeControlApproval, createControlGrant, getControlGrant, revokeControlGrant, runWithControlContext, withControlRequest } from "../lib/security/control-session";
import { selectIndustryStories, defaultIndustryPreferences, normalizeIndustryPreferences } from "../lib/industry-preferences";
import { missionTransition, verifyMissionAction } from "../lib/mission-verification";
import type { LiveStory } from "../lib/types";
import { normalizeSystemAction, browserPlatform } from "../lib/control-actions";

const story = (id: string, title: string, source = "Publisher", kind: LiveStory["kind"] = "feed"): LiveStory => ({ id, title, source, kind, url: `https://example.com/${id}`, summary: "Security research", publishedAt: "2026-09-23T10:00:00Z" });
test("Industry facets intersect, tokenized search and personal boosts stay independent", () => {
  const stories = [story("1", "AI agent security", "Lab", "topic"), story("2", "AI agent research", "News"), story("3", "Other story")];
  const selected = selectIndustryStories(stories, { ...defaultIndustryPreferences, source: "Lab", channel: "topics", topic: "agent", interests: "security, ai" }, "security ai");
  assert.deepEqual(selected.map(s => s.item.id), ["1"]); assert.equal(selected[0].relevance, 20);
  assert.equal(selectIndustryStories(stories, { ...defaultIndustryPreferences, hiddenSources: ["Lab"] }, "").length, 2);
});
test("Industry removes tracking duplicates, same-day headline duplicates and unsafe URLs", () => {
  const first = story("1", "New launch");
  const dupe = { ...story("2", "Different title"), url: first.url + "?utm_source=mail" };
  const sameTitle = story("3", "NEW launch!");
  const unsafe = { ...story("4", "Unsafe"), url: "javascript:alert(1)" };
  assert.equal(selectIndustryStories([first, dupe, sameTitle, unsafe], defaultIndustryPreferences, "").length, 1);
  assert.deepEqual(normalizeIndustryPreferences({ hiddenSources: [1, "Lab"], channel: "wrong" }).hiddenSources, ["Lab"]);
});
test("Control grants expire and cannot expand observation scope", () => {
  const grant = createControlGrant("host", "observe");
  runWithControlContext({ grantId: grant.id }, () => {
    assert.doesNotThrow(() => assertControlAccess("observe"));
    assert.throws(() => assertControlAccess("control"), /observation only/);
  });
  assert.equal(getControlGrant(grant.id, grant.expiresAt), undefined);
});
test("Revocation interrupts access even within a pending async control context", async () => {
  const grant = createControlGrant("host", "control");
  await runWithControlContext({ grantId: grant.id }, async () => {
    assertControlAccess("control"); await Promise.resolve(); revokeControlGrant(grant.id);
    assert.throws(() => assertControlAccess("control"), /Select a device/);
  });
});
test("Action confirmation is bound to exact parameters, expires, and cannot replay", () => {
  const grant = createControlGrant("host", "control");
  const a = actionDigest("/api/system", { action: "type_text", text: "hello" });
  const b = actionDigest("/api/system", { text: "different", action: "type_text" });
  assert.equal(a, actionDigest("/api/system", { text: "hello", action: "type_text" }));
  approveControlAction(grant, a); assert.equal(consumeControlApproval(grant, b), false);
  assert.equal(consumeControlApproval(grant, a), true); assert.equal(consumeControlApproval(grant, a), false);
  approveControlAction(grant, a, Date.now() - 61000); assert.equal(consumeControlApproval(grant, a), false); revokeControlGrant(grant.id);
});
test("Control endpoint blocks missing sessions, forged CSRF, and arbitrary code before execution", async () => {
  let called = 0; const handler = withControlRequest(async () => { called++; return Response.json({ ok: true }); }, "device");
  const req = (body: object, cookie = "", csrf = "") => new Request("http://localhost/api/system", { method: "POST", headers: { origin: "http://localhost", "content-type": "application/json", cookie, "x-control-csrf": csrf }, body: JSON.stringify(body) });
  assert.equal((await handler(req({ action: "set_volume" }))).status, 403);
  const grant = createControlGrant("host", "control"); const cookie = `agentic_control=${grant.id}`;
  assert.equal((await handler(req({ action: "set_volume" }, cookie, "forged"))).status, 403);
  assert.equal((await handler(req({ action: "exec_py" }, cookie, grant.csrf))).status, 403);
  assert.equal(called, 0);
  assert.equal((await handler(req({ action: "set_volume", level: 20 }, cookie, grant.csrf))).status, 200);
  const body = { action: "type_text", text: "hello" };
  const proposal = await handler(req(body, cookie, grant.csrf)); assert.equal(proposal.status, 409); assert.equal(called, 1);
  approveControlAction(grant, (await proposal.json()).digest);
  assert.equal((await handler(req(body, cookie, grant.csrf))).status, 200);
  assert.equal((await handler(req(body, cookie, grant.csrf))).status, 409); revokeControlGrant(grant.id);
});
test("Mission verification rejects failed actions, synthetic clicks, empty extraction and unmet expectations", () => {
  const action = { id: "step", action: "mouse_click" as const, description: "Send" };
  assert.equal(verifyMissionAction(action, { action, success: true, real: false, durationMs: 0 }).verified, false);
  const extract = { ...action, action: "extract_data" as const };
  assert.equal(verifyMissionAction(extract, { action: extract, success: true, durationMs: 1, output: { extractedCount: 0 } }).verified, false);
  assert.equal(verifyMissionAction({ ...extract, expectedResult: "evidence" }, { action: extract, success: true, durationMs: 1, output: { extractedCount: 1, items: ["evidence"] } }).verified, true);
  assert.equal(verifyMissionAction(extract, { action: extract, success: false, error: "Timeout", durationMs: 1 }).reason, "Timeout");
});
test("Completed or cancelled missions cannot resume and paused missions can retry", () => {
  assert.equal(missionTransition("completed", "resume"), null);
  assert.equal(missionTransition("cancelled", "resume"), null);
  assert.equal(missionTransition("paused", "resume"), "running");
  assert.equal(missionTransition("running", "garbage"), null);
});
test("Legacy controls use the server action catalog and platform detection is informational", () => {
  assert.deepEqual(normalizeSystemAction({ action: "send_keys", text: "draft" }), { action: "type_text", text: "draft" });
  assert.deepEqual(normalizeSystemAction({ action: "hotkey", hotkey: "alt_tab" }), { action: "press_hotkey", combo: "Alt+Tab" });
  assert.equal(browserPlatform("Mozilla Android Linux"), "Android");
  assert.equal(browserPlatform("Mozilla iPhone"), "iOS / iPadOS");
});
test("Session API requires explicit consent, a supported host, and same-origin requests", async () => {
  const { POST, GET } = await import("../app/api/control/session/route");
  const request = (body: object, origin = "http://localhost") => new Request("http://localhost/api/control/session", { method: "POST", headers: { origin, "content-type": "application/json", "x-forwarded-host": "localhost" }, body: JSON.stringify(body) });
  assert.equal((await POST(request({ action: "start", deviceId: "host", scope: "observe" }))).status, 400);
  assert.equal((await POST(request({ action: "start", deviceId: "host", scope: "observe", consent: true }, "https://attacker.example"))).status, 403);
  const response = await POST(request({ action: "start", deviceId: "host", scope: "observe", consent: true }));
  if (process.platform !== "win32") { assert.equal(response.status, 409); return; }
  assert.equal(response.status, 200);
  const cookie = response.headers.get("set-cookie")!.split(";")[0];
  const result = await response.json();
  const status = await GET(new Request("http://localhost/api/control/session", { headers: { cookie } }));
  assert.equal((await status.json()).session.scope, "observe");
  const stop = await POST(new Request("http://localhost/api/control/session", { method: "POST", headers: { cookie, origin: "http://localhost", "x-control-csrf": result.csrf }, body: JSON.stringify({ action: "stop" }) }));
  assert.equal(stop.status, 200);
  assert.equal((await (await GET(new Request("http://localhost/api/control/session", { headers: { cookie } }))).json()).session, null);
});
