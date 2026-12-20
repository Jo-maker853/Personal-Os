import { controlGrantFromRequest, isControlSameOrigin, verifyControlCsrf } from "@/lib/security/control-session";
import { getMotorPreferences, resetMotorPreferences, saveMotorPreferences } from "@/lib/server/motor-preferences";
import { normalizeMotorPreferences } from "@/lib/motor-preferences";

export const runtime = "nodejs";

/**
 * Motor preferences — how Jarvis's own mouse & keyboard behave on the real
 * device. GET returns the active tuning (no secrets, no actuation — mirrors
 * the session route's open GET). PUT re-tunes it: control session and CSRF
 * discipline like the action broker, because the tuning directly changes what
 * future device actions do. Individual actuations keep their own approval gates.
 */

function grantOk(request: Request): { ok: true; scope: string } | { ok: false; response: Response } {
  const grant = controlGrantFromRequest(request);
  if (!grant) {
    return {
      ok: false,
      response: Response.json(
        { ok: false, error: "Start a device session using Device access above.", code: "CONTROL_SESSION_REQUIRED" },
        { status: 403 },
      ),
    };
  }
  return { ok: true, scope: grant.scope };
}

export async function GET() {
  const prefs = getMotorPreferences();
  return Response.json(
    { ok: true, preferences: prefs, isDefault: JSON.stringify(prefs) === JSON.stringify(normalizeMotorPreferences(null)) },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function PUT(request: Request) {
  const gate = grantOk(request);
  if (!gate.ok) return gate.response;
  const grant = controlGrantFromRequest(request)!;
  if (grant.scope !== "control") {
    return Response.json({ ok: false, error: "Observation-only sessions cannot change motor preferences." }, { status: 403 });
  }
  if (!isControlSameOrigin(request) || !verifyControlCsrf(request, grant)) {
    return Response.json({ ok: false, error: "Control request origin or CSRF token is invalid." }, { status: 403 });
  }

  let body: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (raw.length > 8192) return Response.json({ ok: false, error: "Payload too large." }, { status: 413 });
    body = JSON.parse(raw);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
  } catch {
    return Response.json({ ok: false, error: "Invalid preferences payload." }, { status: 400 });
  }

  try {
    const saved = body.action === "reset" ? resetMotorPreferences() : saveMotorPreferences(body);
    return Response.json({ ok: true, preferences: saved }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      { ok: false, error: error instanceof Error ? error.message : "Could not save motor preferences." },
      { status: 500 },
    );
  }
}
