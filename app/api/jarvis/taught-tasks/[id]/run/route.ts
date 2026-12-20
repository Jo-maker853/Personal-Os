import { executeRunTaughtTask } from "@/lib/server/jarvis-tools";
import { dispatchJarvisTool } from "@/lib/server/jarvis-agent";
import { sameOriginMutationGuard } from "@/lib/security/request";

export const runtime = "nodejs";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  // Taught tasks actuate the real device; keep execution same-origin.
  const blocked = sameOriginMutationGuard(request);
  if (blocked) return blocked;
  try {
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const clientTimeZone = body.clientTimeZone || "UTC";

    // Replay through the agent's full tool dispatch: recorded steps that name
    // a real tool (device actions, shell, Android) execute for real instead
    // of being keyword-approximated.
    const res = await executeRunTaughtTask({ taskId: id }, clientTimeZone, "user", (tool, args) =>
      dispatchJarvisTool(tool, args),
    );
    if (!res.ok) {
      return Response.json({ error: res.error?.message || "Failed to execute taught task" }, { status: 400 });
    }

    return Response.json(res);
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed to execute taught task." },
      { status: 500 },
    );
  }
}
