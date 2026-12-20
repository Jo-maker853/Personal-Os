import { NextResponse, type NextRequest } from "next/server";
import { TunnelService } from "@/lib/server/tunnel-service";
import {
  REMOTE_SESSION_COOKIE_NAME,
  FALLBACK_REMOTE_SESSION_COOKIE_NAME,
  getPublicTunnelHost,
  verifyRemoteSessionToken,
} from "@/lib/server/tunnel-crypto";
import { isLoopbackRequest } from "@/lib/security/request";

export const runtime = "nodejs";

/**
 * GET /api/tunnel/status
 * Telemetry endpoint returning real-time status, public hostname, token TTL,
 * and active session counts. Supports JSON polling or Server-Sent Events (SSE).
 */
export async function GET(request: NextRequest) {
  const service = TunnelService.getInstance();
  const isCloudflare = Boolean(getPublicTunnelHost(request));
  const loopback = isLoopbackRequest(request);

  // Protect bootstrap URL from external discovery over the public internet
  if (isCloudflare) {
    const cookie = request.cookies.get(REMOTE_SESSION_COOKIE_NAME)?.value ||
      request.cookies.get(FALLBACK_REMOTE_SESSION_COOKIE_NAME)?.value;
    if (!cookie || !verifyRemoteSessionToken(cookie).valid) {
      return NextResponse.json(
        { ok: false, error: "Unauthorized: Status query requires valid session." },
        { status: 403 }
      );
    }
  }

  // The bootstrap URL embeds a single-use claim token: only the loopback
  // dashboard may see it. LAN devices get status without the secret.
  const visibleStatus = () => {
    const status = service.getStatus();
    return loopback ? status : { ...status, bootstrapUrl: null };
  };

  // Handle Server-Sent Events stream if requested
  const acceptHeader = request.headers.get("accept") || "";
  if (acceptHeader.includes("text/event-stream")) {
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        // Send initial status
        const initialData = `data: ${JSON.stringify(visibleStatus())}\n\n`;
        controller.enqueue(encoder.encode(initialData));

        const listener = () => {
          try {
            const data = `data: ${JSON.stringify(visibleStatus())}\n\n`;
            controller.enqueue(encoder.encode(data));
          } catch {
            cleanup();
          }
        };

        service.on("event", listener);

        const heartbeat = setInterval(() => {
          try {
            controller.enqueue(encoder.encode(`: heartbeat\n\n`));
          } catch {
            cleanup();
          }
        }, 15000);

        const cleanup = () => {
          service.off("event", listener);
          clearInterval(heartbeat);
          try {
            controller.close();
          } catch {}
        };

        request.signal.addEventListener("abort", cleanup);
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  }

  return NextResponse.json(visibleStatus());
}
