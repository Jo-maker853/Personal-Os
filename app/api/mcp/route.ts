import {
  MCP_PROTOCOL_VERSION,
  MCP_SERVER_INFO,
  MCP_TOOL_DEFINITIONS,
  processMcpMessage,
} from "@/lib/server/mcp-bridge";
import { isLoopbackRequest } from "@/lib/security/request";
import { extractTokenFromRequest, hasMinimumRole, verifySessionToken } from "@/lib/security/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Authorization = { ok: true; actor: string } | { ok: false; response: Response };

/**
 * MCP transport authority: the operator's loopback peer, or a bearer session
 * token carrying the admin role. Bearer tokens are CSRF-immune by construction
 * (browsers cannot attach a cross-site Authorization header), so no CSRF header
 * is required on that path; cookie-only calls from non-loopback peers are
 * refused rather than trusted.
 */
function authorizeMcp(request: Request): Authorization {
  if (isLoopbackRequest(request)) return { ok: true, actor: "loopback" };
  const token = extractTokenFromRequest(request);
  if (!token) {
    return {
      ok: false,
      response: Response.json(
        { error: "MCP access requires a loopback peer or an admin bearer session token." },
        { status: 401 },
      ),
    };
  }
  const session = verifySessionToken(token);
  if (!session || !hasMinimumRole(session.role, "admin")) {
    return {
      ok: false,
      response: Response.json({ error: "Admin session required for MCP access." }, { status: 403 }),
    };
  }
  return { ok: true, actor: `session:${session.deviceId}` };
}

export async function POST(request: Request) {
  const auth = authorizeMcp(request);
  if (!auth.ok) return auth.response;

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return Response.json(
      { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error." } },
      { status: 400 },
    );
  }

  const outcome = await processMcpMessage(raw, auth.actor);
  if (outcome.body === null) return new Response(null, { status: outcome.status });
  return Response.json(outcome.body, { status: outcome.status });
}

export async function GET(request: Request) {
  const auth = authorizeMcp(request);
  if (!auth.ok) return auth.response;

  return Response.json({
    protocolVersion: MCP_PROTOCOL_VERSION,
    serverInfo: MCP_SERVER_INFO,
    transport: "http-json-rpc",
    endpoint: "/api/mcp",
    auth: "loopback peer or admin bearer session",
    tools: MCP_TOOL_DEFINITIONS,
  });
}
