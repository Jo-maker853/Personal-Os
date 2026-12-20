import { getDatabase } from "@/lib/server/database";
import { listReverseTasks } from "@/lib/server/reverse-engineering-store";
import { analyzeArtifactPath } from "@/lib/server/reverse-engineering-engine";
import { createReverseTask } from "@/lib/server/reverse-engineering-store";
import { sameOriginMutationGuard } from "@/lib/security/request";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const database = getDatabase();
    const url = new URL(request.url);
    const requestedLimit = Number.parseInt(url.searchParams.get("limit") || "20", 10);
    const limit = Number.isFinite(requestedLimit) ? Math.max(1, Math.min(requestedLimit, 100)) : 20;
    const tasks = listReverseTasks(database, limit);
    return Response.json({ ok: true, tasks });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed to list reverse-engineering tasks." },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  const blocked = sameOriginMutationGuard(request);
  if (blocked) return blocked;
  try {
    const raw = await request.text();
    if (raw.length > 4096) {
      return Response.json({ error: "Analysis request is too large." }, { status: 413 });
    }
    const body = JSON.parse(raw) as { path?: unknown };
    if (typeof body.path !== "string" || body.path.trim().length === 0) {
      return Response.json({ error: "An absolute artifact path is required." }, { status: 400 });
    }
    const task = await analyzeArtifactPath(body.path.trim());
    createReverseTask(getDatabase(), task);
    return Response.json({ ok: true, task }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to analyze the artifact.";
    if (/not found/i.test(message)) {
      return Response.json({ error: message }, { status: 404 });
    }
    if (/too large/i.test(message)) {
      return Response.json({ error: message }, { status: 413 });
    }
    if (/absolute path|not a regular file/i.test(message)) {
      return Response.json({ error: message }, { status: 400 });
    }
    return Response.json({ error: message }, { status: 500 });
  }
}
