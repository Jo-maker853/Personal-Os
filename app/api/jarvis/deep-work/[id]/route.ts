import { withControlRequest } from "@/lib/security/control-session";
import { validateDeepWorkOrigin, validateDesktopDelegation } from "@/lib/server/deep-work-request";
import {
  cancelDeepWorkMission,
  getDeepWorkMissionDetail,
  pauseDeepWorkMission,
  resumeDeepWorkMission,
} from "@/lib/server/deep-work-engine";

export const runtime = "nodejs";

export async function GET(
  _request: Request,
  props: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await props.params;
    const detail = getDeepWorkMissionDetail(id);
    return Response.json({ ok: true, ...detail });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load the Deep Work mission.";
    return Response.json({ error: message }, { status: message.includes("not found") ? 404 : 500 });
  }
}

async function handlePost(request: Request, id: string) {
  const originError = validateDeepWorkOrigin(request);
  if (originError) return originError;
  if (!request.headers.get("content-type")?.includes("application/json")) {
    return Response.json({ error: "Content-Type must be application/json." }, { status: 415 });
  }
  let body: { action?: string; answer?: string; desktopControl?: boolean };
  try {
    const raw = await request.text();
    if (raw.length > 8192) return Response.json({ error: "Mission request is too large." }, { status: 413 });
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Malformed JSON payload." }, { status: 400 });
  }
  if (!body || Array.isArray(body) || typeof body !== "object" || !["pause", "resume", "answer", "cancel"].includes(body.action || "")
    || (body.answer !== undefined && (typeof body.answer !== "string" || body.answer.length > 2000))
    || (body.desktopControl !== undefined && typeof body.desktopControl !== "boolean")
    || (body.action === "answer" && !body.answer?.trim())) return Response.json({ error: "Invalid mission action or guidance." }, { status: 400 });
  const delegationError = validateDesktopDelegation(request, body.desktopControl);
  if (delegationError) return delegationError;

  try {
    const action = body.action || "";
    const mission =
      action === "pause" ? pauseDeepWorkMission(id)
      : action === "resume" ? resumeDeepWorkMission(id, undefined, body.desktopControl)
      : action === "answer" ? resumeDeepWorkMission(id, body.answer, body.desktopControl)
      : action === "cancel" ? cancelDeepWorkMission(id)
      : null;
    if (!mission) {
      return Response.json({ error: `Unsupported action "${action}" or mission not found.` }, { status: 400 });
    }
    return Response.json({ ok: true, mission });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed to update the Deep Work mission." },
      { status: 409 },
    );
  }
}

export async function POST(
  request: Request,
  props: { params: Promise<{ id: string }> },
) {
  const { id } = await props.params;
  return withControlRequest((req) => handlePost(req, id), "chat")(request);
}
