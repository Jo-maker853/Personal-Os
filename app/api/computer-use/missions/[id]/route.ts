import { missionTransition } from "@/lib/mission-verification";
import { isControlSameOrigin } from "@/lib/security/control-session";
import { executeNextMissionStep, promoteNextQueuedMission } from "@/lib/server/mission-orchestrator";
import { getDatabase } from "@/lib/server/database";
import {
  getAutonomousMission,
  updateAutonomousMission,
  listComputerUseLogs,
} from "@/lib/server/computer-skills-store";

export const runtime = "nodejs";

export async function GET(
  _request: Request,
  props: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await props.params;
    const database = getDatabase();
    const mission = getAutonomousMission(database, id);
    if (!mission) {
      return Response.json({ error: "Mission not found." }, { status: 404 });
    }

    const logs = listComputerUseLogs(database, id, 50);
    return Response.json({ ok: true, mission, logs });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed to load mission." },
      { status: 500 },
    );
  }
}

export async function POST(
  request: Request,
  props: { params: Promise<{ id: string }> },
) {
  if (!isControlSameOrigin(request)) return Response.json({ error: "Same-origin mission request required." }, { status: 403 });
  try {
    const { id } = await props.params;
    const raw = await request.text();
    if (raw.length > 1024) return Response.json({ error: "Mission request is too large." }, { status: 413 });
    const body = JSON.parse(raw) as { action: "pause" | "resume" | "cancel" };
    const database = getDatabase();
    const mission = getAutonomousMission(database, id);
    if (!mission) {
      return Response.json({ error: "Mission not found." }, { status: 404 });
    }

    const nextStatus = missionTransition(mission.status, body?.action);
    if (!nextStatus) return Response.json({ error: "Invalid transition from " + mission.status }, { status: 409 });
    const updated = updateAutonomousMission(database, id, { status: nextStatus }, mission.revision);
    if (!updated) return Response.json({ error: "Mission state changed. Refresh and retry." }, { status: 409 });
    if (nextStatus === "running") setTimeout(() => void executeNextMissionStep(database, id), 0);
    // A cancelled mission frees the runner — promote the next queued one.
    if (nextStatus === "cancelled") promoteNextQueuedMission(database);
    return Response.json({ ok: true, mission: updated });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed to update mission." },
      { status: error instanceof SyntaxError ? 400 : 500 },
    );
  }
}
