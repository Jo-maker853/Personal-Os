import { NextResponse, type NextRequest } from "next/server";
import { TunnelService } from "@/lib/server/tunnel-service";
import {
  REMOTE_SESSION_COOKIE_NAME,
  FALLBACK_REMOTE_SESSION_COOKIE_NAME,
} from "@/lib/server/tunnel-crypto";

export const runtime = "nodejs";

/**
 * GET & POST /api/tunnel/claim
 * Single-use cryptographic token exchange endpoint.
 * Validates bootstrap token from QR code, consumes it atomically,
 * mints a tamper-proof session, sets the __Host-AgentOS-Remote-Session cookie,
 * and redirects mobile devices to /remote.
 */
async function handleClaim(request: NextRequest) {
  try {
    const url = new URL(request.url);
    let token = url.searchParams.get("token") || "";

    if (!token && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      token = String(body.token || "");
    }

    if (!token) {
      return NextResponse.json(
        { ok: false, error: "Token is required." },
        { status: 401 }
      );
    }

    // Prefer the server-stamped socket address; forwarding headers are
    // client-controlled and only used as a last resort for this binding.
    const peer = request.headers.get("x-agentic-peer-address");
    const clientIp =
      (peer && peer.trim()) ||
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      request.headers.get("cf-connecting-ip") ||
      "127.0.0.1";
    const userAgent = request.headers.get("user-agent") || "";
    const isHttps =
      url.protocol === "https:" ||
      request.headers.get("x-forwarded-proto") === "https" ||
      url.host.includes("trycloudflare.com");

    const service = TunnelService.getInstance();
    const result = service.consumeBootstrapToken(token, clientIp, userAgent, isHttps);

    if (!result.ok) {
      return NextResponse.json(
        { ok: false, error: result.error || "Token validation failed." },
        { status: 401 }
      );
    }

    // Determine response format
    const acceptHeader = request.headers.get("accept") || "";
    const wantsJson =
      acceptHeader.includes("application/json") ||
      url.searchParams.get("format") === "json" ||
      !acceptHeader.includes("text/html");

    const cookieMaxAge = 86400; // 24 hours

    if (wantsJson) {
      const response = NextResponse.json({
        ok: true,
        message: "Bootstrap token claimed successfully.",
        sessionToken: result.sessionToken,
        redirectUrl: "/remote",
      });

      // Set hardened remote session cookies
      if (isHttps) {
        response.cookies.set(REMOTE_SESSION_COOKIE_NAME, result.sessionToken!, {
          httpOnly: true,
          secure: true,
          sameSite: "strict",
          path: "/",
          maxAge: cookieMaxAge,
        });
      }

      // Also set fallback cookie for local/test environments
      response.cookies.set(FALLBACK_REMOTE_SESSION_COOKIE_NAME, result.sessionToken!, {
        httpOnly: true,
        secure: isHttps,
        sameSite: "strict",
        path: "/",
        maxAge: cookieMaxAge,
      });

      return response;
    }

    // HTML response for phone camera scans: 200 OK with instant client redirect to /remote
    const redirectHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="refresh" content="0; url=/remote">
  <title>Agentic OS · Remote Paired</title>
  <style>
    body { background: #07090e; color: #38bdf8; font-family: system-ui, sans-serif; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; }
    .card { text-align: center; padding: 2rem; background: #131624; border: 1px solid rgba(56,189,248,0.3); border-radius: 16px; }
  </style>
</head>
<body>
  <div class="card">
    <h2>Device Paired Successfully</h2>
    <p>Redirecting to Agentic OS Remote...</p>
    <a href="/remote" style="color: #ffffff; text-decoration: underline;">Click here if not redirected</a>
  </div>
  <script>window.location.replace("/remote");</script>
</body>
</html>`;

    const response = new NextResponse(redirectHtml, {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });

    if (isHttps) {
      response.cookies.set(REMOTE_SESSION_COOKIE_NAME, result.sessionToken!, {
        httpOnly: true,
        secure: true,
        sameSite: "strict",
        path: "/",
        maxAge: cookieMaxAge,
      });
    }

    response.cookies.set(FALLBACK_REMOTE_SESSION_COOKIE_NAME, result.sessionToken!, {
      httpOnly: true,
      secure: isHttps,
      sameSite: "strict",
      path: "/",
      maxAge: cookieMaxAge,
    });

    return response;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Claim processing error.";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  return handleClaim(request);
}

export async function POST(request: NextRequest) {
  return handleClaim(request);
}
