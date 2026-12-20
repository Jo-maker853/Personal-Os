import os from "os";
import { isLoopbackRequest, sameOriginMutationGuard } from "@/lib/security/request";
import {
  handlePairByPin,
  handlePairConsume,
  MAX_PAIR_BODY_BYTES,
} from "@/lib/security/pair-exchange";
import {
  initiatePairing,
  revokeDevice,
  getPairedDevice,
} from "@/lib/security/pairing";
import {
  extractTokenFromRequest,
  verifySessionToken,
  validateRequestSecurity,
  type Role,
  hasMinimumRole,
} from "@/lib/security/session";
import {
  createApprovalRequest,
  resolveApprovalRequest,
  listPendingApprovalRequests,
} from "@/lib/security/approval";
import { logAuditEvent, isSystemLockedDown } from "@/lib/security/panic";
import { computeSha256 } from "@/lib/security/crypto";
import { isControlSameOrigin } from "@/lib/security/control-session";
import type { MediaAction } from "@/lib/device-intents";
import {
  realMouseMoveRelative,
  realMouseMove,
  realMouseClick,
  realMouseDrag,
  realMouseScroll,
  realTypeText,
  realPressHotkey,
  takeScreenScreenshotBase64,
  stepVolume,
  setVolumeLevel,
  setMuted,
  sendMediaKey,
  openUrlInDefaultBrowser,
  openNewBrowserTab,
  launchApplication,
  getDeviceSnapshot,
  manageWindow,
} from "@/lib/server/system-bridge";
import {
  createControlGrant,
  runWithControlContext,
  revokeControlGrant,
} from "@/lib/security/control-session";

export const runtime = "nodejs";

function getLocalLanIp(): string {
  try {
    const nets = os.networkInterfaces();
    const candidates: { name: string; ip: string; priority: number }[] = [];
    for (const [name, list] of Object.entries(nets)) {
      if (!list) continue;
      for (const net of list) {
        if (net.family === "IPv4" && !net.internal) {
          let priority = 1;
          const lower = name.toLowerCase();
          if (lower.includes("wi-fi") || lower.includes("wlan") || lower.includes("wireless")) {
            priority = 10;
          } else if (lower.includes("ethernet") || lower.includes("eth") || lower.includes("lan")) {
            priority = 8;
          } else if (lower.includes("tailscale") || lower.includes("vpn") || lower.includes("vethernet")) {
            priority = 2;
          }
          candidates.push({ name, ip: net.address, priority });
        }
      }
    }
    candidates.sort((a, b) => b.priority - a.priority);
    return candidates[0]?.ip || "127.0.0.1";
  } catch {
    return "127.0.0.1";
  }
}

/**
 * GET /api/remote
 * Returns pairing status, device telemetry, or active pending approvals based on authentication.
 */
export async function GET(request: Request) {
  try {
    const token = extractTokenFromRequest(request);
    const session = token ? verifySessionToken(token) : null;
    const lanIp = getLocalLanIp();

    if (!session) {
      return Response.json({
        ok: true,
        authenticated: false,
        lanIp,
        message: "Pairing challenge required to access remote control interface.",
        serverTime: new Date().toISOString(),
      });
    }

    const device = getPairedDevice(session.deviceId);
    const isLocal = session.isLocalLoopback || session.role === "admin";
    const pendingApprovals = isLocal ? listPendingApprovalRequests() : [];
    const snapshot = await getDeviceSnapshot().catch(() => null);

    return Response.json({
      ok: true,
      authenticated: true,
      lanIp,
      session: {
        sessionId: session.sessionId,
        deviceId: session.deviceId,
        role: session.role,
        isLocalLoopback: session.isLocalLoopback,
        expiresAt: new Date(session.expiresAt).toISOString(),
      },
      device: device || null,
      pendingApprovals,
      snapshot,
    });
  } catch (error) {
    return Response.json(
      { ok: false, error: error instanceof Error ? error.message : "Remote status error." },
      { status: 500 }
    );
  }
}

/**
 * POST /api/remote
 * Handles cryptographic pairing lifecycle, action proposals, and HITL approval resolution.
 */
export async function POST(request: Request) {
  try {
    const guard = sameOriginMutationGuard(request);
    if (guard) return guard;

    if (!request.headers.get("content-type")?.includes("application/json")) {
      return Response.json({ ok: false, error: "Content-Type must be application/json." }, { status: 415 });
    }

    const raw = await request.text();
    if (raw.length > MAX_PAIR_BODY_BYTES) {
      return Response.json({ ok: false, error: "Request payload too large." }, { status: 413 });
    }

    const body = JSON.parse(raw) as Record<string, unknown>;
    const action = String(body.action || "").trim();

    // -------------------------------------------------------------------------
    // 1. ACTION: pair_by_pin
    // Consumes an ephemeral pairing token using only the 6-digit PIN. The shared
    // handler also backs /api/remote/pair, the proxy-exempt route unpaired
    // devices call to complete pairing.
    // -------------------------------------------------------------------------
    if (action === "pair_by_pin") {
      return handlePairByPin(request, body);
    }

    // -------------------------------------------------------------------------
    // 2. ACTION: pair_consume
    // Ephemeral pairing token exchange. Replay-immune, constant-time verified.
    // -------------------------------------------------------------------------
    if (action === "pair_consume") {
      return handlePairConsume(request, body);
    }

    // -------------------------------------------------------------------------
    // 3. ACTION: pair_init
    // Generates a 256-bit CSPRNG pairing token and QR code payload.
    // Must be initiated from a trusted local administrative context.
    // -------------------------------------------------------------------------
    if (action === "pair_init") {
      const auth = await validateRequestSecurity(request);
      // Trusted-local = the server-stamped TCP peer address is loopback
      // (lib/security/request.ts). Host / X-Forwarded-Host headers are
      // forgeable and must not mint pairing tokens.
      const trustedLocal = isLoopbackRequest(request) && isControlSameOrigin(request);
      if (!auth.authorized && !trustedLocal) {
        return Response.json({ ok: false, error: "Unauthorized: Only local admin can initiate pairing." }, { status: 401 });
      }

      if (!trustedLocal && (!auth.session || !hasMinimumRole(auth.session.role, "admin"))) {
        return Response.json({ ok: false, error: "Forbidden: Insufficient privileges to initiate pairing." }, { status: 403 });
      }

      const requestedRole = (body.role as Role) || "computer-control";
      if (!["read-only", "routine-only", "computer-control"].includes(requestedRole)) {
        return Response.json({ ok: false, error: "Pairing cannot grant administrator access." }, { status: 400 });
      }
      const lanIp = getLocalLanIp();
      const hostHeader = request.headers.get("host") || "127.0.0.1:3000";
      const port = hostHeader.includes(":") ? hostHeader.split(":")[1] : "3000";
      const serverHost = `${lanIp}:${port}`;

      const pairing = await initiatePairing({
        role: requestedRole,
        requestedByDeviceId: auth.session?.deviceId || "local-host",
        serverHost,
      });

      await logAuditEvent({
        deviceId: auth.session?.deviceId || "local-host",
        actorRole: auth.session?.role || "admin",
        targetCapability: requestedRole,
        parametersHash: computeSha256(pairing.pairingId),
        approvalStatus: "PAIRING_INITIATED",
        executionResult: `SUCCESS: Created challenge ${pairing.pairingId}`,
      });

      return Response.json({
        ok: true,
        pairingId: pairing.pairingId,
        rawToken: pairing.rawToken,
        pin: pairing.pin,
        lanIp,
        port,
        expiresAt: pairing.expiresAt,
        ttlSeconds: 300,
      });
    }

    // -------------------------------------------------------------------------
    // 3. ACTION: propose_action
    // Decouples intention from execution. Remote client proposes an action.
    // -------------------------------------------------------------------------
    if (action === "propose_action") {
      const auth = await validateRequestSecurity(request);
      if (!auth.authorized || !auth.session) {
        return Response.json({ ok: false, error: auth.error || "Unauthorized" }, { status: auth.status });
      }

      const actionType = String(body.actionType || "").trim();
      const targetCapability = (body.targetCapability as Role) || "computer-control";
      const parameters = (body.parameters as Record<string, unknown>) || {};
      const description = String(body.description || `Execution of ${actionType}`).trim();

      if (!actionType) {
        return Response.json({ ok: false, error: "actionType is required." }, { status: 400 });
      }

      const approvalReq = await createApprovalRequest({
        deviceId: auth.session.deviceId,
        targetCapability,
        actionType,
        parameters,
        description,
      });

      await logAuditEvent({
        deviceId: auth.session.deviceId,
        actorRole: auth.session.role,
        targetCapability,
        parametersHash: approvalReq.parametersHash,
        approvalStatus: "ACTION_PROPOSED",
        executionResult: `SUCCESS: Approval request ${approvalReq.requestId} created.`,
      });

      return Response.json({
        ok: true,
        requestId: approvalReq.requestId,
        status: approvalReq.status,
        parametersHash: approvalReq.parametersHash,
        expiresAt: approvalReq.expiresAt,
      });
    }

    // -------------------------------------------------------------------------
    // 4. ACTION: resolve_approval
    // Local admin or trusted operator resolves an ApprovalRequest out-of-band.
    // -------------------------------------------------------------------------
    if (action === "resolve_approval") {
      const auth = await validateRequestSecurity(request);
      if (!auth.authorized || !auth.session) {
        return Response.json({ ok: false, error: auth.error || "Unauthorized" }, { status: auth.status });
      }

      const requestId = String(body.requestId || "").trim();
      const decision = String(body.decision || "").toUpperCase() as "APPROVED" | "REJECTED";

      if (!requestId || !["APPROVED", "REJECTED"].includes(decision)) {
        return Response.json({ ok: false, error: "Invalid requestId or decision." }, { status: 400 });
      }

      try {
        const resolution = await resolveApprovalRequest({
          requestId,
          adminSession: auth.session,
          decision,
        });

        await logAuditEvent({
          deviceId: auth.session.deviceId,
          actorRole: auth.session.role,
          targetCapability: resolution.request.targetCapability,
          parametersHash: resolution.request.parametersHash,
          approvalStatus: `DECISION_${decision}`,
          executionResult: resolution.ticket ? `TICKET_ISSUED:${resolution.ticket.ticketId}` : "REJECTED",
        });

        return Response.json({
          ok: true,
          status: resolution.request.status,
          requestId: resolution.request.requestId,
          ticket: resolution.ticket,
        });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : "Approval resolution failed.";
        return Response.json({ ok: false, error: message }, { status: 400 });
      }
    }

    // -------------------------------------------------------------------------
    // 5. ACTION: revoke_device
    // Revokes a device and atomically terminates all its sessions.
    // -------------------------------------------------------------------------
    if (action === "revoke_device") {
      const auth = await validateRequestSecurity(request);
      if (!auth.authorized || !auth.session) {
        return Response.json({ ok: false, error: auth.error || "Unauthorized" }, { status: auth.status });
      }

      if (!auth.session.isLocalLoopback && !hasMinimumRole(auth.session.role, "admin")) {
        return Response.json({ ok: false, error: "Forbidden: Admin capability required to revoke devices." }, { status: 403 });
      }

      const targetDeviceId = String(body.deviceId || "").trim();
      if (!targetDeviceId) {
        return Response.json({ ok: false, error: "deviceId is required." }, { status: 400 });
      }

      await revokeDevice(targetDeviceId);

      await logAuditEvent({
        deviceId: auth.session.deviceId,
        actorRole: auth.session.role,
        targetCapability: "admin",
        parametersHash: computeSha256(targetDeviceId),
        approvalStatus: "DEVICE_REVOKED",
        executionResult: `SUCCESS: Revoked device ${targetDeviceId}`,
      });

      return Response.json({ ok: true, revoked: true, deviceId: targetDeviceId });
    }

    // -------------------------------------------------------------------------
    // 6. ACTION: system_action / device_action
    // Direct hardware actuation for paired, authenticated mobile controllers.
    // Capability matrix: view < routine < control. Each tap here IS the human
    // approval for that one action; escalation happens on role, not body input.
    // -------------------------------------------------------------------------
    if (action === "system_action" || action === "device_action") {
      if (isSystemLockedDown()) {
        return Response.json({ ok: false, error: "Emergency stop is engaged. All remote actuation is blocked until an operator recovers the host." }, { status: 423 });
      }

      // Authorization is request-bound only. Tokens in bodies leak into logs,
      // proxies, and screenshots and are never accepted here.
      const auth = await validateRequestSecurity(request);
      if (!auth.authorized || !auth.session) {
        return Response.json({ ok: false, error: auth.error || "Unauthorized: Valid remote session required." }, { status: auth.status });
      }

      const subAction = String(body.systemAction || body.subAction || "").trim();

      const VIEW_ACTIONS = new Set(["screenshot", "take_screenshot"]);
      const ROUTINE_ACTIONS = new Set(["volume_step", "set_volume", "toggle_mute", "set_mute", "media_key"]);
      const CONTROL_ACTIONS = new Set([
        "touchpad_move", "move_mouse", "click_mouse", "double_click", "drag_mouse",
        "scroll", "type_text", "send_keys", "press_hotkey", "hotkey",
        "open_url", "new_tab", "launch_app", "manage_window",
      ]);

      if (!VIEW_ACTIONS.has(subAction) && !ROUTINE_ACTIONS.has(subAction) && !CONTROL_ACTIONS.has(subAction)) {
        return Response.json({ ok: false, error: `Unknown system action: ${subAction}` }, { status: 400 });
      }

      const requiredRole: Role = VIEW_ACTIONS.has(subAction)
        ? "read-only"
        : ROUTINE_ACTIONS.has(subAction)
          ? "routine-only"
          : "computer-control";

      if (!hasMinimumRole(auth.session.role, requiredRole)) {
        await logAuditEvent({
          deviceId: auth.session.deviceId,
          actorRole: auth.session.role,
          targetCapability: requiredRole,
          parametersHash: computeSha256(subAction || action),
          approvalStatus: "DENIED",
          executionResult: `BLOCKED: role '${auth.session.role}' lacks '${requiredRole}' for remote '${subAction}'.`,
        });
        return Response.json({ ok: false, error: `Insufficient permissions: '${subAction || "unknown"}' requires the ${requiredRole} capability.` }, { status: 403 });
      }

      // The bridge only accepts grants from the "host" device: the paired
      // session is already authenticated and capability-checked above, so its
      // controller acts as the host input owner for this request. View-only
      // calls get an observe grant; media and input actuation need control.
      let grant;
      try {
        grant = createControlGrant("host", VIEW_ACTIONS.has(subAction) ? "observe" : "control");
      } catch (err) {
        const status = err instanceof Error && "status" in err ? Number((err as { status: number }).status) : 500;
        return Response.json({ ok: false, error: err instanceof Error ? err.message : "Could not create the device grant." }, { status });
      }

      try {
        return await runWithControlContext({ grantId: grant.id, sensitiveApproved: true }, async () => {

          try {
            switch (subAction) {
              case "touchpad_move": {
                const dx = Number(body.dx) || 0;
                const dy = Number(body.dy) || 0;
                const result = await realMouseMoveRelative("takeover", dx, dy);
                return Response.json({ ok: true, move: result });
              }
              case "move_mouse": {
                const x = Number(body.x) || 0;
                const y = Number(body.y) || 0;
                const result = await realMouseMove("takeover", x, y);
                return Response.json({ ok: true, input: result });
              }
              case "click_mouse": {
                const x = body.x === undefined ? undefined : Number(body.x);
                const y = body.y === undefined ? undefined : Number(body.y);
                const button = body.button === "right" || body.button === "middle" ? body.button : "left";
                const result = await realMouseClick("takeover", x, y, button);
                return Response.json({ ok: true, input: result });
              }
              case "double_click": {
                const x = body.x === undefined ? undefined : Number(body.x);
                const y = body.y === undefined ? undefined : Number(body.y);
                const result = await realMouseClick("takeover", x, y, "left", { double: true });
                return Response.json({ ok: true, input: result });
              }
              case "drag_mouse": {
                const startX = Number(body.startX) || 0;
                const startY = Number(body.startY) || 0;
                const endX = Number(body.endX) || 0;
                const endY = Number(body.endY) || 0;
                const result = await realMouseDrag("takeover", startX, startY, endX, endY);
                return Response.json({ ok: true, input: result });
              }
              case "scroll": {
                let dy = Number(body.dy) || 0;
                if (dy !== 0 && Math.abs(dy) < 120) {
                  dy = Math.sign(dy) * 120;
                }
                // Match the bridge's notch clamp so a fast flick cannot send an
                // absurd scroll delta in a single PowerShell action.
                if (Math.abs(dy) > 1200) {
                  dy = Math.sign(dy) * 1200;
                }
                const result = await realMouseScroll("takeover", dy);
                return Response.json({ ok: true, input: result });
              }
              case "type_text":
              case "send_keys": {
                const text = String(body.text || "");
                const result = await realTypeText("takeover", text);
                return Response.json({ ok: true, input: result });
              }
              case "press_hotkey":
              case "hotkey": {
                let combo = String(body.combo || body.hotkey || "").trim().toLowerCase();
                if (combo === "alt_tab") combo = "alt+tab";
                if (combo === "win") combo = "ctrl+esc";
                if (combo === "win+d") {
                  await manageWindow("minimize", "").catch(() => null);
                  return Response.json({ ok: true, input: { performed: "win+d", granted: true } });
                }
                const result = await realPressHotkey("takeover", combo);
                return Response.json({ ok: true, input: result });
              }
              case "screenshot":
              case "take_screenshot": {
                // Return the capture inline; the previous disk-artifact path
                // returned an object the mobile client cannot render and left
                // timestamped PNGs accumulating on the host.
                const shot = await takeScreenScreenshotBase64();
                return Response.json({ ok: true, screenshot: shot.base64, width: shot.width, height: shot.height });
              }
              case "volume_step": {
                const delta = Number(body.delta) || 10;
                const result = await stepVolume(delta);
                return Response.json({ ok: true, volume: result });
              }
              case "set_volume": {
                const level = Number(body.level);
                if (!Number.isFinite(level)) {
                  return Response.json({ ok: false, error: "Volume level must be a number between 0 and 100." }, { status: 400 });
                }
                const result = await setVolumeLevel(Math.max(0, Math.min(100, Math.round(level))));
                return Response.json({ ok: true, volume: result });
              }
              case "toggle_mute": {
                const snap = await getDeviceSnapshot().catch(() => null);
                const currentlyMuted = snap ? snap.muted : false;
                const result = await setMuted(!currentlyMuted);
                return Response.json({ ok: true, volume: result });
              }
              case "set_mute": {
                let muted: boolean;
                if (body.muted === "toggle" || body.muted === undefined) {
                  const snap = await getDeviceSnapshot().catch(() => null);
                  muted = snap ? !snap.muted : true;
                } else {
                  muted = Boolean(body.muted);
                }
                const result = await setMuted(muted);
                return Response.json({ ok: true, volume: result });
              }
              case "media_key": {
                let media = String(body.media || "toggle");
                if (media === "play_pause") media = "toggle";
                if (!["play", "pause", "toggle", "next", "previous", "stop"].includes(media)) return Response.json({ ok: false, error: "Unsupported media key." }, { status: 400 });
                const result = await sendMediaKey(media as MediaAction);
                return Response.json({ ok: true, media: result });
              }
              case "new_tab": {
                const url = typeof body.url === "string" ? body.url : undefined;
                const result = await openNewBrowserTab(url);
                return Response.json({ ok: true, tab: result });
              }
              case "open_url": {
                const url = String(body.url || "");
                const result = await openUrlInDefaultBrowser(url);
                return Response.json({ ok: true, opened: result });
              }
              case "launch_app": {
                const app = String(body.app || "");
                const result = await launchApplication(app);
                return Response.json({ ok: true, launched: result });
              }
              case "manage_window": {
                const winAction = typeof body.windowAction === "string" ? body.windowAction : "focus";
                const side = typeof body.side === "string" ? body.side : "left";
                if (!["focus", "minimize", "maximize", "restore", "close", "snap"].includes(winAction) || !["left", "right", "top", "bottom"].includes(side)) return Response.json({ ok: false, error: "Unsupported window action or side." }, { status: 400 });
                const res = await manageWindow(winAction as Parameters<typeof manageWindow>[0], String(body.title || ""), side as Parameters<typeof manageWindow>[2]);
                return Response.json({ ok: true, window: res });
              }
              default:
                return Response.json({ ok: false, error: `Unknown system action: ${subAction}` }, { status: 400 });
            }
          } catch (err: unknown) {
            const message = err instanceof Error ? err.message : "System action execution failed.";
            return Response.json({ ok: false, error: message }, { status: 500 });
          }
        });
      } finally {
        revokeControlGrant(grant.id);
      }
    }

    return Response.json({ ok: false, error: "Unknown action." }, { status: 400 });
  } catch (error) {
    return Response.json(
      { ok: false, error: error instanceof Error ? error.message : "Remote control error." },
      { status: 500 }
    );
  }
}
