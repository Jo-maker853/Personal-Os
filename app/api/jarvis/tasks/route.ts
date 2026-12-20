import { withControlRequest } from "@/lib/security/control-session";
import { enqueueJarvisTask, jarvisTaskStats, listJarvisTasks } from "@/lib/server/jarvis-task-engine";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const limit = Number.parseInt(url.searchParams.get("limit") || "30", 10);
    return Response.json({
      ok: true,
      tasks: listJarvisTasks(Number.isFinite(limit) ? limit : 30),
      stats: jarvisTaskStats(),
    });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed to list Jarvis tasks." },
      { status: 500 },
    );
  }
}

async function handlePost(request: Request) {
  if (!request.headers.get("content-type")?.includes("application/json")) {
    return Response.json({ error: "Content-Type must be application/json." }, { status: 415 });
  }
  const raw = await request.text();
  if (raw.length > 8192) {
    return Response.json({ error: "Task request is too large." }, { status: 413 });
  }

  let body: { message?: string; mode?: "chat" | "voice"; clientTimeZone?: string };
  try {
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Malformed JSON payload." }, { status: 400 });
  }

  const message = (body.message || "").trim();
  if (!message) {
    return Response.json({ error: "A task instruction is required." }, { status: 400 });
  }

  try {
    const task = enqueueJarvisTask({
      message,
      mode: body.mode,
      source: "api",
      clientTimeZone: body.clientTimeZone,
    });
    return Response.json({ ok: true, task }, { status: 201 });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed to enqueue the task." },
      { status: 400 },
    );
  }
}

export const POST = withControlRequest(handlePost, "chat");
