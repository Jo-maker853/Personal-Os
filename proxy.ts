import { NextResponse, type NextRequest } from "next/server";
import {
  REMOTE_SESSION_COOKIE_NAME,
  FALLBACK_REMOTE_SESSION_COOKIE_NAME,
  getPublicTunnelHost,
  verifyRemoteSessionToken,
} from "./lib/server/tunnel-crypto";
import { SESSION_COOKIE_NAME, verifySessionToken } from "./lib/security/session";

const loopbackHosts = new Set(["localhost", "127.0.0.1", "0.0.0.0", "[::1]", "::1"]);

// Mutating /api requests from non-loopback peers require a remote session.
// These prefixes are exempt: they carry their own auth (webhook signatures,
// OAuth flows, relay bearer secrets, single-use claim tokens) or are inert.
// /api/remote/pair is the pairing exchange: it only consumes credentials
// (6-digit PIN with 5-attempt lockout, or a 256-bit pairing token) that the
// loopback dashboard minted minutes earlier, so an unpaired device can
// complete pairing without holding a session yet.
const MUTATION_AUTH_EXEMPT_PREFIXES = [
  "/api/webhooks/",
  "/api/auth/",
  "/api/relay/",
  "/api/tunnel/claim",
  "/api/remote/pair",
  "/api/client-error",
];
const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function hasLoopbackPeer(request: NextRequest): boolean {
  const peer = (request.headers.get("x-agentic-peer-address") || "")
    .trim()
    .toLowerCase();
  if (!peer) return false;
  const address = peer.replace(/^\[/, "").replace(/\]$/, "").replace(/^::ffff:/, "");
  return address === "127.0.0.1" || address === "::1";
}

function hasValidRemoteSession(request: NextRequest): boolean {
  const sessionCookie =
    request.cookies.get(REMOTE_SESSION_COOKIE_NAME)?.value ||
    request.cookies.get(FALLBACK_REMOTE_SESSION_COOKIE_NAME)?.value;
  if (sessionCookie && verifyRemoteSessionToken(sessionCookie).valid) return true;

  // A paired LAN device authenticates with the app session minted by
  // /api/remote/pair (PIN or pairing-token exchange). It travels as a Bearer
  // header (localStorage on the phone) or the agentic_session cookie. Both are
  // HMAC-signed and verified against the server-side session store here, so a
  // paired phone is not locked out of every mutating API by the gate above.
  const bearer = (request.headers.get("authorization") || "").toLowerCase().startsWith("bearer ")
    ? request.headers.get("authorization")!.slice(7).trim()
    : null;
  const appSession = bearer || request.cookies.get(SESSION_COOKIE_NAME)?.value || null;
  if (appSession && verifySessionToken(appSession)) return true;

  return false;
}

/**
 * Validates whether the incoming hostname belongs to loopback or private LAN ranges.
 */
export function isAllowedHost(value: string): boolean {
  try {
    const parsed = new URL(value);
    const hostname = parsed.hostname.toLowerCase();
    if (loopbackHosts.has(hostname)) return true;

    const parts = hostname.split(".").map(Number);
    if (parts.length === 4 && parts.every((p) => !isNaN(p) && p >= 0 && p <= 255)) {
      if (parts[0] === 127) return true; // Loopback
      if (parts[0] === 10) return true; // Class A Private
      if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true; // Class B Private
      if (parts[0] === 192 && parts[1] === 168) return true; // Class C Private
      if (parts[0] === 169 && parts[1] === 254) return true; // Link-local
      if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true; // CGNAT
    }

    if (
      hostname === "::1" ||
      (hostname.startsWith("[") && (hostname.slice(1).startsWith("fe80:") || hostname.slice(1).startsWith("fc") || hostname.slice(1).startsWith("fd")))
    ) {
      return true;
    }

    return false;
  } catch {
    return false;
  }
}

/**
 * Validates whether the request Origin matches the server Host header.
 */
export function isSameOrigin(value: string, request: NextRequest): boolean {
  try {
    const requestUrl = new URL(request.url);
    requestUrl.host = request.headers.get("host") || requestUrl.host;
    return new URL(value).origin === requestUrl.origin;
  } catch {
    return false;
  }
}

/**
 * Injects hardened security headers to prevent clickjacking and script tampering.
 */
function applySecurityHeaders(response: NextResponse): void {
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set(
    "Content-Security-Policy",
    "default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:; connect-src 'self' wss: https:;"
  );
}

/**
 * Next.js Edge Proxy / Middleware Gatekeeper
 * 1. Enforces cryptographic session authentication for external Cloudflare Quick Tunnel traffic.
 * 2. Blocks unauthenticated reconnaissance with empty 403 Forbidden responses.
 * 3. Prevents loopback and LAN header forgery.
 * 4. Preserves LAN and loopback access for local operational dashboards.
 */
export function proxy(request: NextRequest): NextResponse {
  const url = new URL(request.url);
  const hostHeader = request.headers.get("host") || "";
  const forwardedHost = request.headers.get("x-forwarded-host") || "";
  const hosts = [hostHeader, forwardedHost, url.host].filter(Boolean);
  const parseHost = (value: string): string | null => {
    try {
      if (!/^[a-z0-9.:\[\]-]+$/i.test(value)) return null;
      return new URL(`http://${value}`).hostname.toLowerCase();
    } catch {
      return null;
    }
  };
  const tunnelHost = getPublicTunnelHost(request);
  const isCloudflareTunnel = Boolean(tunnelHost);

  // ───────────────────────────────────────────────────────────────────────────
  // A. CLOUDFLARE QUICK TUNNEL INGRESS PROTECTION
  // ───────────────────────────────────────────────────────────────────────────
  if (isCloudflareTunnel) {
    // 1. Allow webhook ingress (Meta deliveries etc.) — adapters verify the
    //    payload signature downstream; there is no browser session to check.
    if (url.pathname.startsWith("/api/webhooks/")) {
      const response = NextResponse.next();
      applySecurityHeaders(response);
      return response;
    }

    // 2. Allow single-use bootstrap token claim endpoint for initial phone handshake
    if (url.pathname === "/api/tunnel/claim") {
      const response = NextResponse.next();
      applySecurityHeaders(response);
      return response;
    }

    // 3. Allow Next.js internal static assets
    if (
      url.pathname.startsWith("/_next/") ||
      url.pathname === "/favicon.ico"
    ) {
      return NextResponse.next();
    }

    // 4. Authenticate remote session cookie
    const sessionCookie =
      request.cookies.get(REMOTE_SESSION_COOKIE_NAME)?.value ||
      request.cookies.get(FALLBACK_REMOTE_SESSION_COOKIE_NAME)?.value;

    if (!sessionCookie) {
      // Return immediate empty 403 Forbidden to halt reconnaissance
      return new NextResponse(null, { status: 403 });
    }

    const verification = verifyRemoteSessionToken(sessionCookie);
    if (!verification.valid) {
      // Invalid, tampered, or expired session token
      return new NextResponse(null, { status: 403 });
    }

    if (url.pathname.startsWith("/api/") && !["GET", "HEAD", "OPTIONS"].includes(request.method)) {
      const origin = request.headers.get("origin");
      let sameOrigin = false;
      try {
        sameOrigin = Boolean(origin && tunnelHost && new URL(origin).origin === `https://${tunnelHost}`);
      } catch {
        sameOrigin = false;
      }
      if (!sameOrigin) return NextResponse.json({ error: "Cross-site control requests are blocked." }, { status: 403 });
    }

    // Authenticated remote request: attach edge hardening headers and permit
    const response = NextResponse.next();
    applySecurityHeaders(response);
    return response;
  }

  // ───────────────────────────────────────────────────────────────────────────
  // B. LOCALHOST & LAN INGRESS PROTECTION (Existing Policy)
  // ───────────────────────────────────────────────────────────────────────────

  // Allow webhooks bypass for external integrations
  if (url.pathname.startsWith("/api/webhooks/")) {
    return NextResponse.next();
  }

  // Enforce host validation for local network
  if (hosts.some((host) => !parseHost(host) || !isAllowedHost(`http://${host}`))) {
    return NextResponse.json(
      { error: "Control Center only accepts requests from this computer or local network." },
      { status: 403 }
    );
  }

  // Cross-site request forgery prevention for API endpoints
  if (url.pathname.startsWith("/api/")) {
    const origin = request.headers.get("origin");
    if (origin && !isSameOrigin(origin, request)) {
      return NextResponse.json(
        { error: "Cross-site requests are blocked." },
        { status: 403 }
      );
    }
  }

  // Session gate for mutating API calls: any non-loopback peer (LAN device,
  // tunneled client, SSRF origin) must carry a valid remote session. The
  // loopback decision reads the server-stamped socket address, not headers.
  if (
    url.pathname.startsWith("/api/") &&
    MUTATING_METHODS.has(request.method.toUpperCase()) &&
    !MUTATION_AUTH_EXEMPT_PREFIXES.some((prefix) => url.pathname.startsWith(prefix)) &&
    !hasLoopbackPeer(request) &&
    !hasValidRemoteSession(request)
  ) {
    return NextResponse.json(
      { error: "Pair this device to control the host, or use the local dashboard." },
      { status: 401 }
    );
  }

  return NextResponse.next();
}

export const middleware = proxy;
export default proxy;

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico).*)",
  ],
};
