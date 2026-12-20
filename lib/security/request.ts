/**
 * Shared request-origin checks. Loopback detection trusts ONLY the
 * `x-agentic-peer-address` header, which server.mjs stamps from the real TCP
 * socket on every request. Client-controlled headers (Host, X-Forwarded-For,
 * X-Real-IP) are forgeable by any LAN device and must never grant local-admin
 * trust: a spoofed Host header used to be enough to mint an admin session.
 */
export function isLoopbackRequest(request: Request): boolean {
  try {
    const peer = (request.headers.get("x-agentic-peer-address") || "")
      .trim()
      .toLowerCase();
    if (!peer) return false;
    const address = peer.replace(/^\[/, "").replace(/\]$/, "").replace(/^::ffff:/, "");
    return address === "127.0.0.1" || address === "::1";
  } catch {
    return false;
  }
}

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Defense-in-depth gate for mutating routes that execute real host actions.
 * The proxy middleware already enforces same-origin for /api, but execution
 * routes must not depend on middleware config staying correct. Browsers always
 * send Origin on mutating fetches; a mismatching Origin is rejected. Non-browser
 * clients (no Origin header) remain subject to the network perimeter.
 * Returns a Response to send, or null when the request may proceed.
 */
export function sameOriginMutationGuard(request: Request): Response | null {
  if (!MUTATING_METHODS.has(request.method.toUpperCase())) return null;
  const origin = request.headers.get("origin");
  if (!origin) return null;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const requestHost = (request.headers.get("host") || "").toLowerCase();
    if (originHost !== requestHost) {
      return Response.json(
        { ok: false, error: "Cross-origin requests are not allowed for this action.", code: "ORIGIN_MISMATCH" },
        { status: 403 },
      );
    }
  } catch {
    return Response.json(
      { ok: false, error: "Invalid Origin header.", code: "ORIGIN_MISMATCH" },
      { status: 403 },
    );
  }
  return null;
}
