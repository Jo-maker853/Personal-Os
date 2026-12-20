import { getDatabase } from "@/lib/server/database";
import { listAutonomousMissions } from "@/lib/server/computer-skills-store";
import { startAutonomousMission } from "@/lib/server/mission-orchestrator";
import type { AgentInputMode } from "@/lib/computer-use-types";
import { isControlSameOrigin } from "@/lib/security/control-session";

export const runtime = "nodejs";

const INPUT_MODES: AgentInputMode[] = ["agent_owned", "auto_idle", "takeover"];

export async function GET(request: Request) {
  try {
    const database = getDatabase();
    const url = new URL(request.url);
    const requestedLimit = Number.parseInt(url.searchParams.get("limit") || "20", 10);
    const limit = Number.isFinite(requestedLimit) ? Math.max(1, Math.min(requestedLimit, 50)) : 20;
    const missions = listAutonomousMissions(database, limit);
    return Response.json({ ok: true, missions });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed to list missions." },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  if (!isControlSameOrigin(request)) return Response.json({ error: "Same-origin mission request required." }, { status: 403 });
  try {
    const raw = await request.text();
    if (raw.length > 4096) return Response.json({ error: "Mission request is too large." }, { status: 413 });
    const body = JSON.parse(raw) as {
      goal: string;
      expectedOutcome?: string;
      mode?: "away" | "interactive";
      userAway?: boolean;
      inputMode?: AgentInputMode;
    };

    if (!body || typeof body !== "object" || Array.isArray(body) || typeof body.goal !== "string" || !body.goal.trim() || body.goal.length > 2000) {
      return Response.json({ error: "A mission goal of 1–2000 characters is required." }, { status: 400 });
    }
    if (typeof body.expectedOutcome !== "string" || body.expectedOutcome.trim().length < 3 || body.expectedOutcome.length > 160) {
      return Response.json({ error: "Specify 3–160 characters of literal text the source must contain." }, { status: 400 });
    }

    const database = getDatabase();
    const mission = await startAutonomousMission(database, {
      goal: body.goal.trim(),
      expectedOutcome: body.expectedOutcome.trim(),
      mode: body.mode || "away",
      userAway: body.userAway !== false,
      inputMode: body.inputMode && INPUT_MODES.includes(body.inputMode) ? body.inputMode : undefined,
    });

    return Response.json({ ok: true, mission }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to launch autonomous mission.";
    const status = /active mission|Another mission/.test(message) ? 409 : error instanceof SyntaxError || /HTTPS source URL|literal text|consent session|research only|source must contain/.test(message) ? 400 : 500;
    return Response.json(
      { error: message },
      { status },
    );
  }
}
