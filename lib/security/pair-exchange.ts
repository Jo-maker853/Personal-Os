import { consumePairingByPin, consumePairingToken } from "./pairing";
import { buildSessionCookieHeaders } from "./session";
import { logAuditEvent } from "./panic";
import { computeSha256 } from "./crypto";

/**
 * Shared pairing-exchange handlers for POST /api/remote and POST /api/remote/pair.
 *
 * These are the ONLY pairing actions an unpaired device may perform: each one
 * must present a live credential (6-digit PIN with a 5-attempt lockout, or a
 * 256-bit pairing token bound to its pairingId) that the loopback dashboard
 * minted minutes earlier. Neither action grants administrator capability and
 * neither can initiate a challenge — pair_init stays local-admin only.
 */

export const MAX_PAIR_BODY_BYTES = 4096;

function secureFlag(request: Request): boolean {
  // The Next server usually sees a plain-http URL even behind the Cloudflare
  // tunnel, so an https detection here is only a cookie flag hint, not a
  // trust decision. HttpOnly + SameSite=Strict apply in both cases.
  return request.url.startsWith("https://");
}

/**
 * ACTION: pair_by_pin — consumes an active pairing challenge using only the 6-digit PIN.
 */
export async function handlePairByPin(request: Request, body: Record<string, unknown>): Promise<Response> {
  const pin = String(body.pin || "").trim();
  const deviceName = String(body.deviceName || "Remote Mobile").trim();

  if (!pin) {
    return Response.json({ ok: false, error: "PIN is required." }, { status: 400 });
  }

  try {
    const result = await consumePairingByPin({
      pin,
      deviceName,
      userAgent: request.headers.get("user-agent") || undefined,
    });

    await logAuditEvent({
      deviceId: result.deviceId,
      actorRole: result.role,
      targetCapability: result.role,
      parametersHash: computeSha256(pin),
      approvalStatus: "DEVICE_PAIRED_BY_PIN",
      executionResult: `SUCCESS: Device paired with role ${result.role}`,
    });

    const res = Response.json({
      ok: true,
      deviceId: result.deviceId,
      sessionToken: result.sessionToken,
      csrfToken: result.csrfToken,
      role: result.role,
    });

    buildSessionCookieHeaders(result.sessionToken, result.csrfToken, {
      isSecure: secureFlag(request),
    }).forEach((val, key) => {
      res.headers.append(key, val);
    });

    return res;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Pairing PIN verification failed.";
    return Response.json({ ok: false, error: message }, { status: 400 });
  }
}

/**
 * ACTION: pair_consume — ephemeral pairing token exchange (replay-immune,
 * constant-time verified, optional PIN).
 */
export async function handlePairConsume(request: Request, body: Record<string, unknown>): Promise<Response> {
  const pairingId = String(body.pairingId || "").trim();
  const rawToken = String(body.rawToken || "").trim();
  const pin = body.pin ? String(body.pin).trim() : undefined;
  const deviceName = String(body.deviceName || "Remote Client").trim();

  if (!pairingId || !rawToken) {
    if (pin) {
      return handlePairByPin(request, body);
    }

    return Response.json(
      { ok: false, error: "Missing required pairing credentials (pairingId, rawToken)." },
      { status: 400 }
    );
  }

  try {
    const result = await consumePairingToken({
      pairingId,
      rawToken,
      pin,
      deviceName,
      userAgent: request.headers.get("user-agent") || undefined,
    });

    await logAuditEvent({
      deviceId: result.deviceId,
      actorRole: result.role,
      targetCapability: result.role,
      parametersHash: computeSha256(pairingId),
      approvalStatus: "DEVICE_PAIRED",
      executionResult: `SUCCESS: Device paired with role ${result.role}`,
    });

    const res = Response.json({
      ok: true,
      deviceId: result.deviceId,
      sessionToken: result.sessionToken,
      csrfToken: result.csrfToken,
      role: result.role,
    });

    buildSessionCookieHeaders(result.sessionToken, result.csrfToken, {
      isSecure: secureFlag(request),
    }).forEach((val, key) => {
      res.headers.append(key, val);
    });

    return res;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Pairing token consumption failed.";
    return Response.json(
      { ok: false, error: message },
      { status: 400 }
    );
  }
}
