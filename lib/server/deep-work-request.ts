import { controlGrantFromRequest, isControlSameOrigin, verifyControlCsrf } from "@/lib/security/control-session";

export function validateDeepWorkOrigin(request: Request): Response | undefined {
  if (!isControlSameOrigin(request)) return Response.json({ error: "Mission requests require the same origin." }, { status: 403 });
}

export function validateDesktopDelegation(request: Request, desktopControl: unknown): Response | undefined {
  if (desktopControl !== true) return;
  const grant = controlGrantFromRequest(request);
  if (!grant || grant.scope !== "control" || !verifyControlCsrf(request, grant)) {
    return Response.json({ error: "Start a device control session before delegating desktop work." }, { status: 403 });
  }
}
