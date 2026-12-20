import { getDatabase } from "@/lib/server/database";
import {
  createReverseTask,
  deleteReverseTask,
  getReverseTask,
} from "@/lib/server/reverse-engineering-store";
import { analyzeArtifactPath } from "@/lib/server/reverse-engineering-engine";
import { sameOriginMutationGuard } from "@/lib/security/request";

export const runtime = "nodejs";

export async function GET(_request: Request, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  try {
    const task = getReverseTask(getDatabase(), id);
    if (!task) return Response.json({ error: "Reverse-engineering task not found." }, { status: 404 });
    return Response.json({ ok: true, task });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed to load the reverse-engineering task." },
      { status: 500 },
    );
  }
}

/** Re-run the analysis for a stored task against its original path. */
export async function POST(request: Request, props: { params: Promise<{ id: string }> }) {
  const blocked = sameOriginMutationGuard(request);
  if (blocked) return blocked;
  const { id } = await props.params;
  try {
    const database = getDatabase();
    const existing = getReverseTask(database, id);
    if (!existing) return Response.json({ error: "Reverse-engineering task not found." }, { status: 404 });
    const task = await analyzeArtifactPath(existing.path);
    database
      .prepare("DELETE FROM reverse_engineering_tasks WHERE id = ?")
      .run(id);
    createReverseTask(database, task);
    return Response.json({ ok: true, task });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to re-analyze the artifact.";
    const status = /not found/i.test(message) ? 404 : /too large/i.test(message) ? 413 : 500;
    return Response.json({ error: message }, { status });
  }
}

export async function DELETE(request: Request, props: { params: Promise<{ id: string }> }) {
  const blocked = sameOriginMutationGuard(request);
  if (blocked) return blocked;
  const { id } = await props.params;
  try {
    const deleted = deleteReverseTask(getDatabase(), id);
    if (!deleted) return Response.json({ error: "Reverse-engineering task not found." }, { status: 404 });
    return Response.json({ ok: true });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed to delete the reverse-engineering task." },
      { status: 500 },
    );
  }
}
