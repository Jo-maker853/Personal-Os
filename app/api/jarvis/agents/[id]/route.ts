import { withControlRequest } from "@/lib/security/control-session";
import { deleteCrewAgent, updateCrewAgent } from "@/lib/server/jarvis-crew";

export const runtime = "nodejs";

async function handlePatch(request: Request, id: string) {
  const body = await request.json().catch(() => ({}));
  try {
    const agent = updateCrewAgent(id, body);
    if (!agent) return Response.json({ error: "Agent not found." }, { status: 404 });
    return Response.json({ ok: true, agent });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed to update the agent." },
      { status: 400 },
    );
  }
}

async function handleDelete(request: Request, id: string) {
  try {
    const deleted = deleteCrewAgent(id);
    if (!deleted) return Response.json({ error: "Agent not found." }, { status: 404 });
    return Response.json({ ok: true });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed to delete the agent." },
      { status: 500 },
    );
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!request.headers.get("content-type")?.includes("application/json")) {
    return Response.json({ error: "Content-Type must be application/json." }, { status: 415 });
  }
  const { id } = await params;
  return withControlRequest((req) => handlePatch(req, id), "chat")(request);
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withControlRequest((req) => handleDelete(req, id), "chat")(request);
}
