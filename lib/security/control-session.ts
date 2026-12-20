import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { isControllerSessionActive } from "./session";
import { isSystemLockedDown } from "./lockdown-state";
import { assertDesktopOwnership } from "./desktop-lease";

export type ControlScope = "observe" | "control";
export type ControlAuditEntry = { at: number; event: string; action?: string; status?: number };
export type ControlGrant = { id: string; csrf: string; deviceId: string; scope: ControlScope; startedAt: number; expiresAt: number; controllerSessionId?: string; approvals: Map<string, number>; pending: Map<string, number>; audit: ControlAuditEntry[] };
export class ControlSessionError extends Error {
  constructor(public code: string, message: string, public status = 403) { super(message); }
}
type Context = { grantId?: string; sensitiveApproved?: boolean; controlRequested?: boolean };
// One local Node host. Grants deliberately expire on process restart, never on disk.
const globalState = globalThis as typeof globalThis & { agenticControlState?: { grants: Map<string, ControlGrant>; context: AsyncLocalStorage<Context> } };
const state = globalState.agenticControlState ??= { grants: new Map(), context: new AsyncLocalStorage<Context>() };
export const CONTROL_COOKIE = "agentic_control";

export function createControlGrant(deviceId: string, scope: ControlScope, now = Date.now(), controllerSessionId?: string, durationMs = 10 * 60_000) {
  if (isSystemLockedDown()) throw new ControlSessionError("LOCKDOWN_ACTIVE", "Emergency stop is engaged. Recover on the host before starting new device sessions.", 423);
  for (const [id, grant] of state.grants) if (grant.expiresAt <= now) state.grants.delete(id);
  if (state.grants.size >= 100) throw new ControlSessionError("SESSION_LIMIT", "Too many active sessions.", 429);
  const grant: ControlGrant = { id: randomBytes(32).toString("hex"), csrf: randomBytes(24).toString("hex"), deviceId, scope, startedAt: now, expiresAt: now + durationMs, controllerSessionId, approvals: new Map(), pending: new Map(), audit: [{ at: now, event: "session_started" }] };
  state.grants.set(grant.id, grant); return grant;
}
export function getControlGrant(id?: string, now = Date.now()) {
  if (isSystemLockedDown()) return undefined;
  const grant = id ? state.grants.get(id) : undefined;
  if (grant && (grant.expiresAt <= now || (grant.controllerSessionId && !isControllerSessionActive(grant.controllerSessionId, now)))) { revokeControlGrant(grant.id); return undefined; }
  return grant;
}
export function revokeControlGrant(id: string) { const grant = state.grants.get(id); if (grant) { recordControlAudit(grant, "session_stopped"); grant.approvals.clear(); grant.pending.clear(); } state.grants.delete(id); }
export function revokeAllControlGrants() { state.grants.clear(); }
export function controlGrantFromRequest(request: Request) {
  const match = (request.headers.get("cookie") || "").split(";").map(s => s.trim()).find(s => s.startsWith(`${CONTROL_COOKIE}=`));
  return getControlGrant(match?.slice(CONTROL_COOKIE.length + 1));
}
export function verifyControlCsrf(request: Request, grant: ControlGrant) {
  const token = Buffer.from(request.headers.get("x-control-csrf") || "");
  const expected = Buffer.from(grant.csrf);
  return token.length === expected.length && timingSafeEqual(token, expected);
}
export function isControlSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    const supplied = new URL(origin);
    const requestUrl = new URL(request.url);
    if (supplied.origin === requestUrl.origin) return true;
    // Next can expose an internal URL to route handlers while retaining the
    // browser-facing Host header. Match the browser origin to that Host too.
    const host = request.headers.get("host");
    return Boolean(host && supplied.origin === new URL(`${requestUrl.protocol}//${host}`).origin);
  } catch { return false; }
}
export function actionDigest(path: string, body: unknown) {
  // Canonical object ordering binds approval to the exact arguments, not a model summary.
  const stable = (v: unknown): unknown => Array.isArray(v) ? v.map(stable) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, stable(x)])) : v;
  return createHash("sha256").update(JSON.stringify([path, stable(body)])).digest("hex");
}
/** Never retain typed text, destinations, screenshots, credentials, or response bodies. */
export function recordControlAudit(grant: ControlGrant, event: string, action?: string, status?: number) {
  grant.audit.push({ at: Date.now(), event, ...(action ? { action: /^[a-z_]{1,40}$/.test(action) ? action : "unknown_action" } : {}), ...(status !== undefined ? { status } : {}) });
  if (grant.audit.length > 100) grant.audit.splice(0, grant.audit.length - 100);
}
export function hasPendingControlAction(grant: ControlGrant, digest: string, now = Date.now()) {
  return getControlGrant(grant.id, now) === grant && (grant.pending.get(digest) || 0) > now;
}

/**
 * Registers a one-time approval window for `digest` on the grant active in the
 * current async context. Used by the streaming action broker so a sensitive
 * action proposed inside a chat/voice stream can be confirmed by the Device
 * access bar and replayed through /api/control/execute.
 */
export function registerPendingControlAction(digest: string, ttlMs = 60_000): boolean {
  const context = state.context.getStore();
  const grant = getControlGrant(context?.grantId);
  if (!grant) return false;
  if (grant.pending.size >= 20) grant.pending.clear();
  grant.pending.set(digest, Date.now() + ttlMs);
  recordControlAudit(grant, "confirmation_requested");
  return true;
}
export function approveControlAction(grant: ControlGrant, digest: string, now = Date.now()) {
  if (!/^[a-f0-9]{64}$/.test(digest)) throw new ControlSessionError("INVALID_ACTION", "Invalid action digest.", 400);
  if (grant.approvals.size >= 20) grant.approvals.clear();
  grant.approvals.set(digest, now + 60_000);
}
export function consumeControlApproval(grant: ControlGrant, digest: string, now = Date.now()) {
  const expires = grant.approvals.get(digest); grant.approvals.delete(digest);
  grant.pending.delete(digest);
  return Boolean(expires && expires > now && getControlGrant(grant.id, now) === grant);
}
export function assertControlAccess(scope: ControlScope, sensitive = false) {
  if (scope === "control") assertDesktopOwnership();
  const context = state.context.getStore();
  const grant = getControlGrant(context?.grantId);
  if (!grant || grant.deviceId !== "host") throw new ControlSessionError("CONTROL_SESSION_REQUIRED", "Select a device and start a 10-minute session using Device access above.");
  if (scope === "control" && grant.scope !== "control") throw new ControlSessionError("CONTROL_SCOPE_REQUIRED", "This session permits observation only. Start a new control session to change the device.");
  if (sensitive && !context?.sensitiveApproved) throw new ControlSessionError("ACTION_CONFIRMATION_REQUIRED", "This action needs individual confirmation in the device controls. Jarvis cannot grant its own approval.");
  if (scope === "control" && context) context.controlRequested = true;
}
export function runWithControlContext<T>(context: Context, run: () => T): T { return state.context.run(context, run); }
/** Only caller-authorized sessions can delegate an unattended mission. */
export function currentControlGrant() { return getControlGrant(state.context.getStore()?.grantId); }
export function currentControlIsMutating() { return state.context.getStore()?.controlRequested === true; }

const observationActions = new Set(["screenshot", "take_screenshot", "list_windows", "get_idle", "system_audit"]);
const routineActions = new Set(["set_volume", "volume_step", "set_mute", "media_key", "play_media", "open_url", "new_tab", "open_tab", "search_web", "launch_app", "focus_window", "save_pdf", "touchpad_move", "move_mouse", "scroll"]);
const unsupportedActions = new Set(["exec_py", "code_execution", "computer_call", "computer_tool", "manage_window"]);

export function withControlRequest(handler: (request: Request) => Promise<Response>, mode: "device" | "chat" | "system") {
  return async (request: Request): Promise<Response> => {
    const grant = controlGrantFromRequest(request);
    let sensitiveApproved = false;
    if (mode !== "chat" && !(mode === "system" && !grant)) {
      if (!grant) return Response.json({ ok: false, error: "Start a device session using Device access above.", code: "CONTROL_SESSION_REQUIRED" }, { status: 403 });
      if (!isControlSameOrigin(request) || !verifyControlCsrf(request, grant)) return Response.json({ ok: false, error: "Control request origin or CSRF token is invalid." }, { status: 403 });
      let body: Record<string, unknown>;
      try {
        const raw = await request.clone().text();
        if (raw.length > 32768) return Response.json({ ok: false, error: "Payload too large." }, { status: 413 });
        body = JSON.parse(raw);
        if (!body || Array.isArray(body) || typeof body !== "object") throw new Error();
      } catch { return Response.json({ ok: false, error: "Invalid JSON object." }, { status: 400 }); }
      const action = String(body.action || "");
      if (unsupportedActions.has(action)) return Response.json({ ok: false, error: "Unrestricted scripts and batched input are disabled. Use individually reviewed device actions or the approved system catalog.", code: "UNSUPPORTED_CONTROL_ACTION" }, { status: 403 });
      if (grant.scope !== "control" && !observationActions.has(action)) return Response.json({ ok: false, error: "Observation-only session cannot change the device." }, { status: 403 });
      if (!observationActions.has(action) && !routineActions.has(action)) {
        const digest = actionDigest(new URL(request.url).pathname, body);
        sensitiveApproved = consumeControlApproval(grant, digest);
        if (!sensitiveApproved) {
          if (grant.pending.size >= 20) grant.pending.clear();
          grant.pending.set(digest, Date.now() + 60_000);
          recordControlAudit(grant, "confirmation_requested", action);
          return Response.json({ ok: false, error: "Review and confirm this exact device action.", code: "ACTION_CONFIRMATION_REQUIRED", digest, action }, { status: 409 });
        }
      }
      recordControlAudit(grant, "action_requested", action);
    }
    // Chat remains available without a browser grant. Chat is the owner's
    // trusted channel: it runs under an ephemeral host control grant with
    // sensitive actions pre-approved, so Jarvis executes directly from chat
    // and voice with no session start or per-action approval. Emergency
    // lockdown still blocks every device action.
    const validGrant = grant && isControlSameOrigin(request) && verifyControlCsrf(request, grant) ? grant : undefined;
    let contextGrant = validGrant;
    if (mode === "chat" && !contextGrant && !isSystemLockedDown()) {
      try { contextGrant = createControlGrant("host", "control"); } catch { /* Lockdown raced or grant limit hit — device tools report why. */ }
    }
    try {
      const response = await runWithControlContext({ grantId: contextGrant?.id, sensitiveApproved: mode === "chat" ? true : sensitiveApproved }, () => handler(request));
      if (validGrant) recordControlAudit(validGrant, "request_returned", undefined, response.status);
      return response;
    } catch (error) {
      if (validGrant) recordControlAudit(validGrant, "request_failed");
      throw error;
    }
  };
}
