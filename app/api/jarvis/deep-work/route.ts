import { withControlRequest } from "@/lib/security/control-session";
import { createDeepWorkMissionPlan, listDeepWorkMissionSummaries } from "@/lib/server/deep-work-engine";
import { validateDeepWorkOrigin, validateDesktopDelegation } from "@/lib/server/deep-work-request";
import { normalizeDeepWorkBudget } from "@/lib/deep-work-policy";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const limit = Number.parseInt(url.searchParams.get("limit") || "30", 10);
    return Response.json({
      ok: true,
      missions: listDeepWorkMissionSummaries(Number.isFinite(limit) ? limit : 30),
    });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed to list Deep Work missions." },
      { status: 500 },
    );
  }
}

async function handlePost(request: Request) {
  const originError = validateDeepWorkOrigin(request);
  if (originError) return originError;
  if (!request.headers.get("content-type")?.includes("application/json")) {
    return Response.json({ error: "Content-Type must be application/json." }, { status: 415 });
  }
  const raw = await request.text();
  if (raw.length > 8192) {
    return Response.json({ error: "Mission request is too large." }, { status: 413 });
  }

  let body: { objective?: string; source?: string; focus?: string; budgetMinutes?: number; desktopControl?: boolean };
  try {
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Malformed JSON payload." }, { status: 400 });
  }

  if (!body || Array.isArray(body) || typeof body !== "object" || typeof body.objective !== "string"
    || (body.desktopControl !== undefined && typeof body.desktopControl !== "boolean")
    || (body.focus !== undefined && !["auto", "research", "journalism", "software", "desktop", "analysis"].includes(body.focus))) {
    return Response.json({ error: "Provide a mission objective and valid mission options." }, { status: 400 });
  }
  const objective = body.objective.trim();
  if (objective.length > 4000) return Response.json({ error: "Mission objectives are limited to 4000 characters." }, { status: 400 });
  try { normalizeDeepWorkBudget(body.budgetMinutes); } catch (error) { return Response.json({ error: (error as Error).message }, { status: 400 }); }
  const delegationError = validateDesktopDelegation(request, body.desktopControl);
  if (delegationError) return delegationError;
  if (!objective) {
    return Response.json({ error: "A mission objective is required." }, { status: 400 });
  }

  try {
    const source = body.source === "work" || body.source === "voice" || body.source === "tool" ? body.source : "work";
    const detail = await createDeepWorkMissionPlan({ objective, source, focus: body.focus, budgetMinutes: body.budgetMinutes, desktopControl: body.desktopControl });
    return Response.json({ ok: true, ...detail }, { status: 201 });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed to start the Deep Work mission." },
      { status: 400 },
    );
  }
}

export const POST = withControlRequest(handlePost, "chat");
