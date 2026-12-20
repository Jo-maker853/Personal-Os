import { hostname } from "node:os";
import { isLoopbackRequest } from "@/lib/security/request";
import { CONTROL_COOKIE, ControlSessionError, approveControlAction, controlGrantFromRequest, createControlGrant, hasPendingControlAction, isControlSameOrigin, recordControlAudit, revokeControlGrant, verifyControlCsrf } from "@/lib/security/control-session";
import { validateRequestSecurity } from "@/lib/security/session";

export const runtime = "nodejs";
const device = () => ({ id: "host", name: hostname(), platform: process.platform, available: process.platform === "win32", capabilities: process.platform === "win32" ? ["Screen capture", "Media", "Browser launch", "Reviewed input"] : [], permissionState: process.platform === "win32" ? "Windows user-session access; elevated and secure desktops are unavailable. OS calls may still deny access." : "Native control adapter not installed for this platform." });
function headers() { return { "Cache-Control": "no-store" }; }
export async function GET(request: Request) {
  const grant = controlGrantFromRequest(request);
  return Response.json({ device: device(), session: grant ? { deviceId: grant.deviceId, scope: grant.scope, startedAt: grant.startedAt, expiresAt: grant.expiresAt, csrf: grant.csrf, capabilities: grant.scope === "observe" ? ["Screen capture", "Window inspection"] : device().capabilities, audit: grant.audit } : null, pendingApprovals: grant ? grant.pending.size : 0, checkedAt: Date.now() }, { headers: headers() });
}
export async function POST(request: Request) {
  if (!isControlSameOrigin(request)) return Response.json({ error: "Same-origin consent is required." }, { status: 403 });
  const grant = controlGrantFromRequest(request);
  let body: Record<string, unknown>;
  try { const raw = await request.text(); if (raw.length > 2048) throw new Error(); body = JSON.parse(raw); if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error(); }
  catch { return Response.json({ error: "Invalid session request." }, { status: 400 }); }
  if (body.action === "stop" || body.action === "approve") {
    if (!grant || !verifyControlCsrf(request, grant)) return Response.json({ error: "Session expired or CSRF token invalid." }, { status: 403 });
    if (body.action === "approve") {
      if (body.confirmed !== true || grant.scope !== "control" || typeof body.digest !== "string" || !/^[a-f0-9]{64}$/.test(body.digest)) return Response.json({ error: "Explicit action confirmation is required." }, { status: 400 });
      if (!hasPendingControlAction(grant, body.digest)) return Response.json({ error: "Action proposal expired or was never requested. Review the action again." }, { status: 409 });
      approveControlAction(grant, body.digest);
      recordControlAudit(grant, "action_approved");
      return Response.json({ ok: true }, { headers: headers() });
    }
    revokeControlGrant(grant.id);
    return Response.json({ ok: true, audit: grant.audit }, { headers: { ...headers(), "Set-Cookie": `${CONTROL_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0` } });
  }
  if (body.action !== "start" || body.deviceId !== "host" || body.consent !== true || !["observe", "control"].includes(String(body.scope))) return Response.json({ error: "Choose an available device, access level, and explicitly consent." }, { status: 400 });
  // "full" is the owner's standing Full Access grant (Jarvis chat / Computer Use
  // console). Still memory-only, still revoked by Stop / emergency lockdown.
  const fullAccess = body.mode === "full";
  const durationMs = fullAccess ? 24 * 60 * 60_000 : 10 * 60_000;
  if (!device().available) return Response.json({ error: "Native control is implemented only for the Windows host." }, { status: 409 });
  const url = new URL(request.url);
  // Local trust comes from the server-stamped TCP peer address only (see
  // lib/security/request.ts); Host / X-Forwarded-Host headers are forgeable.
  const local = isLoopbackRequest(request);
  let controllerSessionId: string | undefined;
  if (!local) {
    const auth = await validateRequestSecurity(request, "computer-control");
    if (!auth.authorized) return Response.json({ error: "Pair this controller with computer-control permission on the host first." }, { status: 403 });
    controllerSessionId = auth.session!.sessionId;
  }
  if (grant) revokeControlGrant(grant.id);
  try {
    const next = createControlGrant("host", body.scope as "observe" | "control", Date.now(), controllerSessionId, durationMs);
    return Response.json({ ok: true, expiresAt: next.expiresAt, csrf: next.csrf, scope: next.scope, mode: fullAccess ? "full" : "standard" }, { headers: { ...headers(), "Set-Cookie": `${CONTROL_COOKIE}=${next.id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.floor(durationMs / 1000)}${url.protocol === "https:" ? "; Secure" : ""}` } });
  } catch (error) {
    if (error instanceof ControlSessionError) return Response.json({ error: error.message, code: error.code }, { status: error.status });
    throw error;
  }
}
