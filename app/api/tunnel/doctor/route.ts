import net from "node:net";
import os from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { NextResponse, type NextRequest } from "next/server";
import { TunnelService } from "@/lib/server/tunnel-service";
import {
  REMOTE_SESSION_COOKIE_NAME,
  FALLBACK_REMOTE_SESSION_COOKIE_NAME,
  buildCookieString,
} from "@/lib/server/tunnel-crypto";
import { isLoopbackRequest } from "@/lib/security/request";
import { extractTokenFromRequest, verifySessionToken, hasMinimumRole } from "@/lib/security/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const execFileAsync = promisify(execFile);

function localTargetReachable(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const finish = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(800);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
  });
}

async function cloudflaredVersion(binaryPath: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(binaryPath, ["--version"], {
      timeout: 4000,
      windowsHide: true,
    });
    const match = stdout.match(/(\d+\.\d+\.\d+)/);
    return match ? match[1] : stdout.trim().slice(0, 80) || null;
  } catch {
    return null;
  }
}

/** Sample real cookies through the shared builder instead of asserting constants. */
function cookieSanity() {
  const secureCookie = buildCookieString(REMOTE_SESSION_COOKIE_NAME, "doctor-sanity", {
    isSecure: true,
    maxAge: 60,
  });
  const insecureFallback = buildCookieString(FALLBACK_REMOTE_SESSION_COOKIE_NAME, "doctor-sanity", {
    isSecure: false,
    maxAge: 60,
  });
  const lowerSecure = secureCookie.toLowerCase();
  const lowerFallback = insecureFallback.toLowerCase();

  return {
    hostPrefixName: REMOTE_SESSION_COOKIE_NAME,
    fallbackName: FALLBACK_REMOTE_SESSION_COOKIE_NAME,
    hostPrefixValid: REMOTE_SESSION_COOKIE_NAME.startsWith("__Host-"),
    secureFlags: {
      secure: lowerSecure.includes("secure"),
      httpOnly: lowerSecure.includes("httponly"),
      sameSiteStrict: lowerSecure.includes("samesite=strict"),
      pathRoot: lowerSecure.includes("path=/"),
      noDomainAttribute: !/;\s*domain=/i.test(secureCookie),
    },
    insecureFallbackFlags: {
      secure: lowerFallback.includes("secure"),
      httpOnly: lowerFallback.includes("httponly"),
      sameSiteStrict: lowerFallback.includes("samesite=strict"),
    },
    note: "__Host- cookies require Secure + Path=/ + no Domain, so they only work on https origins; the fallback cookie carries LAN/tunnel http claims.",
  };
}

function lanAddressCandidates(): string[] {
  const candidates: string[] = [];
  try {
    for (const list of Object.values(os.networkInterfaces())) {
      if (!list) continue;
      for (const net of list) {
        if (net.family === "IPv4" && !net.internal) candidates.push(net.address);
      }
    }
  } catch {}
  return candidates;
}

/**
 * GET /api/tunnel/doctor
 * Read-only mobile-connectivity diagnostic for the local dashboard (or an
 * authenticated admin session). Reports actionable facts — never secret
 * values — about the cloudflared binary, tunnel lifecycle, local target
 * reachability, cookie hardening, LAN QR candidates, and WhatsApp gateway
 * environment presence.
 */
export async function GET(request: NextRequest) {
  try {
    const token = extractTokenFromRequest(request);
    const session = token ? verifySessionToken(token) : null;
    if (!isLoopbackRequest(request) && (!session || !hasMinimumRole(session.role, "admin"))) {
      return NextResponse.json(
        { ok: false, error: "The connectivity doctor is only available to the local dashboard or an admin session." },
        { status: 403 }
      );
    }

    const service = TunnelService.getInstance();
    const status = service.getStatus();
    const binaryPath = service.discoverBinary();
    const version = binaryPath ? await cloudflaredVersion(binaryPath) : null;

    const localTargetOk = await localTargetReachable(service.diagnosticsConfig.host, service.diagnosticsConfig.port);
    const pidLock = service.readPidLock();

    const whatsappEnv = (name: string): boolean => Boolean((process.env[name] || "").trim());

    return NextResponse.json({
      ok: true,
      generatedAt: new Date().toISOString(),
      cloudflared: {
        found: Boolean(binaryPath),
        path: binaryPath,
        version,
        hints: binaryPath
          ? []
          : [
              "cloudflared.exe was not found. Install it or set CLOUDFLARED_PATH to the full executable path.",
              `Checked: %USERPROFILE%\\.9router\\bin, .\\bin, Program Files, chocolatey, scoop, winget links.`,
            ],
      },
      tunnel: {
        state: status.state,
        publicUrl: status.publicUrl,
        publicHost: status.publicHost,
        pid: status.pid,
        uptimeSeconds: status.uptimeSeconds,
        lastError: status.lastError,
        activeSessionsCount: status.activeSessionsCount,
        isClaimed: status.isClaimed,
        hasActiveBootstrapToken: Boolean(status.bootstrapUrl),
        tokenExpiresAt: status.tokenExpiresAt,
        tokenTtlRemainingMs: status.tokenTtlRemainingMs,
      },
      config: {
        port: service.diagnosticsConfig.port,
        host: service.diagnosticsConfig.host,
        localTarget: `http://${service.diagnosticsConfig.host}:${service.diagnosticsConfig.port}`,
        localTargetReachable: localTargetOk,
        startupTimeoutMs: service.diagnosticsConfig.startupTimeoutMs,
        bootstrapTokenTtlSeconds: service.diagnosticsConfig.bootstrapTokenTtlSeconds,
        pidLock: { present: pidLock !== null, pid: pidLock, alive: pidLock ? service.isProcessAlive(pidLock) : null },
        bootstrapTokenMintable:
          Boolean(binaryPath) && !["STARTING", "TERMINATING"].includes(status.state),
      },
      cookies: cookieSanity(),
      lan: {
        addressCandidates: lanAddressCandidates(),
        port: service.diagnosticsConfig.port,
      },
      whatsapp: {
        provider: (process.env.WHATSAPP_PROVIDER || "meta").trim() || "meta",
        envPresent: {
          WHATSAPP_VERIFY_TOKEN: whatsappEnv("WHATSAPP_VERIFY_TOKEN"),
          WHATSAPP_APP_SECRET: whatsappEnv("WHATSAPP_APP_SECRET"),
          WHATSAPP_ACCESS_TOKEN: whatsappEnv("WHATSAPP_ACCESS_TOKEN"),
          WHATSAPP_PHONE_NUMBER_ID: whatsappEnv("WHATSAPP_PHONE_NUMBER_ID"),
          WHATSAPP_ALLOWED_NUMBERS: whatsappEnv("WHATSAPP_ALLOWED_NUMBERS"),
        },
        allowlistEntries: (process.env.WHATSAPP_ALLOWED_NUMBERS || "")
          .split(",")
          .map((entry) => entry.trim())
          .filter(Boolean).length,
      },
      checks: {
        localTargetReachable: localTargetOk,
        cloudflaredFound: Boolean(binaryPath),
        tunnelReady: status.state === "READY",
        bootstrapTokenMintable: Boolean(binaryPath) && !["STARTING", "TERMINATING"].includes(status.state),
      },
    });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "Doctor failed." },
      { status: 500 }
    );
  }
}
