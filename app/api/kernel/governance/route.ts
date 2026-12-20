import { getGovernanceTimeline, governanceMirrorAvailable, listGovernedJobs } from "@/lib/server/governance-mirror";
import { isLoopbackRequest } from "@/lib/security/request";
import { extractTokenFromRequest, hasMinimumRole, verifySessionToken } from "@/lib/security/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Operator control plane for the event-sourced governance runtime. Same
 * authority as the MCP transport: loopback peers or admin bearer sessions.
 * The timeline contains digests only — no raw arguments or results.
 */
function authorize(request: Request): Response | null {
  if (isLoopbackRequest(request)) return null;
  const token = extractTokenFromRequest(request);
  if (!token) {
    return Response.json({ error: "Loopback peer or admin bearer session required." }, { status: 401 });
  }
  const session = verifySessionToken(token);
  if (!session || !hasMinimumRole(session.role, "admin")) {
    return Response.json({ error: "Admin session required." }, { status: 403 });
  }
  return null;
}

export async function GET(request: Request) {
  const rejection = authorize(request);
  if (rejection) return rejection;

  const { searchParams } = new URL(request.url);
  const missionId = searchParams.get("mission")?.trim();
  if (missionId) {
    return Response.json({
      mirrorAvailable: governanceMirrorAvailable(),
      timeline: getGovernanceTimeline(missionId),
    });
  }
  return Response.json({
    mirrorAvailable: governanceMirrorAvailable(),
    jobs: listGovernedJobs(20),
  });
}
