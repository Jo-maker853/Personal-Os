import { withControlRequest } from "@/lib/security/control-session";
import { cancelJarvisTask, forgetJarvisTask, getJarvisTask } from "@/lib/server/jarvis-task-engine";

export const runtime = "nodejs";

export async function GET(
  _request: Request,
  props: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await props.params;
    const task = getJarvisTask(id);
    if (!task) return Response.json({ error: "Task not found." }, { status: 404 });
    return Response.json({ ok: true, task });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed to load the task." },
      { status: 500 },
    );
  }
}

async function handleDelete(request: Request, id: string) {
  const url = new URL(request.url);
  // ?purge=1 removes a finished task from history; the default cancels it.
  const purge = url.searchParams.get("purge") === "1";
  try {
    if (purge) {
      const removed = forgetJarvisTask(id);
      if (!removed) return Response.json({ error: "Task not found." }, { status: 404 });
      return Response.json({ ok: true, removed: true });
    }
    const task = cancelJarvisTask(id);
    if (!task) return Response.json({ error: "Task not found." }, { status: 404 });
    return Response.json({ ok: true, task });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed to cancel the task." },
      { status: 500 },
    );
  }
}

export async function DELETE(
  request: Request,
  props: { params: Promise<{ id: string }> },
) {
  const { id } = await props.params;
  return withControlRequest((req) => handleDelete(req, id), "chat")(request);
}
