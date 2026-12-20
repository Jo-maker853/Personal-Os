import { getDatabase } from "@/lib/server/database";
import { getReverseTask } from "@/lib/server/reverse-engineering-store";
import { compareReverseTasks } from "@/lib/server/reverse-engineering-compare";
import { sameOriginMutationGuard } from "@/lib/security/request";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const blocked = sameOriginMutationGuard(request);
  if (blocked) return blocked;
  try {
    const raw = await request.text();
    if (raw.length > 4096) {
      return Response.json({ error: "Comparison request is too large." }, { status: 413 });
    }
    const body = JSON.parse(raw) as { leftId?: unknown; rightId?: unknown };
    const leftId = typeof body.leftId === "string" ? body.leftId.trim() : "";
    const rightId = typeof body.rightId === "string" ? body.rightId.trim() : "";
    if (!leftId || !rightId) {
      return Response.json({ error: "Two analysis task ids (leftId and rightId) are required." }, { status: 400 });
    }
    if (leftId === rightId) {
      return Response.json({ error: "Select two different analysis tasks to compare." }, { status: 400 });
    }
    const database = getDatabase();
    const left = getReverseTask(database, leftId);
    if (!left) return Response.json({ error: "Left analysis task not found." }, { status: 404 });
    const right = getReverseTask(database, rightId);
    if (!right) return Response.json({ error: "Right analysis task not found." }, { status: 404 });
    const comparison = compareReverseTasks(left, right);
    return Response.json({ ok: true, comparison });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed to compare the analysis tasks." },
      { status: 500 },
    );
  }
}
