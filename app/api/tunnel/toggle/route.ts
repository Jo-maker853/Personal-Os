import { NextResponse, type NextRequest } from "next/server";
import { TunnelService } from "@/lib/server/tunnel-service";
import { getPublicTunnelHost } from "@/lib/server/tunnel-crypto";
import { isLoopbackRequest } from "@/lib/security/request";
import { extractTokenFromRequest, verifySessionToken, hasMinimumRole } from "@/lib/security/session";

export const runtime = "nodejs";

/**
 * POST /api/tunnel/toggle
 * Starts, stops, restarts, or regenerates the cryptographic token for Cloudflare Quick Tunnel.
 */
export async function POST(request: NextRequest) {
  try {
    // A remote-controller cookie is not authority to create pairing links or
    // change the tunnel lifecycle. Management stays on the local dashboard.
    if (getPublicTunnelHost(request)) {
      return NextResponse.json(
        { ok: false, error: "Tunnel management is local-only." },
        { status: 403 }
      );
    }

    // LAN devices are untrusted for tunnel lifecycle control: only the
    // loopback dashboard or an authenticated admin session may manage it.
    const token = extractTokenFromRequest(request);
    const session = token ? verifySessionToken(token) : null;
    if (!isLoopbackRequest(request) && (!session || !hasMinimumRole(session.role, "admin"))) {
      return NextResponse.json(
        { ok: false, error: "Tunnel management requires the local dashboard or an admin session." },
        { status: 403 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const action = String(body.action || "start").toLowerCase().trim();
    const service = TunnelService.getInstance();

    switch (action) {
      case "start": {
        const status = await service.start();
        return NextResponse.json(status);
      }

      case "stop": {
        const status = await service.stop();
        return NextResponse.json(status);
      }

      case "restart": {
        await service.stop();
        const status = await service.start();
        return NextResponse.json(status);
      }

      case "regenerate_token": {
        service.mintBootstrapToken();
        return NextResponse.json(service.getStatus());
      }

      default:
        return NextResponse.json(
          { ok: false, error: `Invalid action: ${action}. Valid: start, stop, restart, regenerate_token.` },
          { status: 400 }
        );
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Tunnel toggle operation failed.";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
