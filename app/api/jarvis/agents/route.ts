import { withControlRequest } from "@/lib/security/control-session";
import { CREW_CAPABILITIES, createCrewAgent, listCrewAgents } from "@/lib/server/jarvis-crew";

export const runtime = "nodejs";

export async function GET() {
  try {
    return Response.json({ ok: true, agents: listCrewAgents(), capabilities: CREW_CAPABILITIES });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed to list crew agents." },
      { status: 500 },
    );
  }
}

async function handlePost(request: Request) {
  if (!request.headers.get("content-type")?.includes("application/json")) {
    return Response.json({ error: "Content-Type must be application/json." }, { status: 415 });
  }
  const body = await request.json().catch(() => ({}));
  try {
    const agent = createCrewAgent({
      name: String(body.name || ""),
      persona: String(body.persona || ""),
      capabilities: Array.isArray(body.capabilities) ? body.capabilities : undefined,
      accent: typeof body.accent === "string" ? body.accent : undefined,
    });
    return Response.json({ ok: true, agent }, { status: 201 });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed to create the agent." },
      { status: 400 },
    );
  }
}

export const POST = withControlRequest(handlePost, "chat");
