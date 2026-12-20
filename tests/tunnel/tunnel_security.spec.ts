import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { NextRequest } from "next/server";
import { proxy as middleware } from "../../proxy";
import { TunnelService } from "../../lib/server/tunnel-service";
import {
  REMOTE_SESSION_COOKIE_NAME,
  FALLBACK_REMOTE_SESSION_COOKIE_NAME,
  mintRemoteSession,
  verifyRemoteSessionToken,
} from "../../lib/server/tunnel-crypto";
import { GET as claimRouteGet } from "../../app/api/tunnel/claim/route";
import { POST as toggleRoutePost } from "../../app/api/tunnel/toggle/route";
import { GET as statusRouteGet } from "../../app/api/tunnel/status/route";

test.describe("Cloudflare Quick Tunnel & Zero-Config Remote Access Subsystem", () => {
  const service = TunnelService.getInstance();
  const testPidPath = path.join(process.cwd(), ".cloudflared.test.pid");

  test.beforeEach(() => {
    // Reset service test state before each run
    try {
      if (fs.existsSync(testPidPath)) fs.unlinkSync(testPidPath);
    } catch {}
  });

  test.after(() => {
    // Clean up any test state
    try {
      service.stopSync();
      const defaultPidPath = path.join(process.cwd(), ".cloudflared.pid");
      if (fs.existsSync(defaultPidPath)) fs.unlinkSync(defaultPidPath);
      if (fs.existsSync(testPidPath)) fs.unlinkSync(testPidPath);
    } catch {}
  });

  // ───────────────────────────────────────────────────────────────────────────
  // 1. Unauthenticated Public Ingress Rejection
  // ───────────────────────────────────────────────────────────────────────────
  test("1. Unauthenticated Public Ingress Rejection: Rejects unauthenticated trycloudflare.com requests with 403 Forbidden", async () => {
    const testHost = "edge-node-77a.trycloudflare.com";

    // Simulate request coming from public Cloudflare tunnel to private system API
    const unauthenticatedReq = new NextRequest(`https://${testHost}/api/system`, {
      headers: {
        host: testHost,
        "x-forwarded-host": testHost,
      },
    });

    const res = middleware(unauthenticatedReq);
    assert.equal(res.status, 403, "Must return 403 Forbidden for unauthenticated edge requests");

    // Must return empty body to halt external reconnaissance
    const body = await res.text();
    assert.equal(body, "", "Payload must be empty to prevent information disclosure");
  });

  // ───────────────────────────────────────────────────────────────────────────
  // 2. Token Consumption & Replay Immunity
  // ───────────────────────────────────────────────────────────────────────────
  test("2. Token Consumption & Replay Immunity: Single-use token returns 200 on first claim and 401 on replay attempt", async () => {
    // Mint high-entropy 256-bit token
    const tokenRecord = service.mintBootstrapToken(300);
    const validToken = tokenRecord.token;

    // First request: Phone scans QR code
    const firstClaimReq = new NextRequest(
      `https://agent-gateway.trycloudflare.com/api/tunnel/claim?token=${validToken}`,
      {
        headers: {
          host: "agent-gateway.trycloudflare.com",
          accept: "application/json",
        },
      }
    );

    const firstRes = await claimRouteGet(firstClaimReq);
    assert.equal(firstRes.status, 200, "First claim request must succeed with 200 OK");

    const firstData = await firstRes.json();
    assert.equal(firstData.ok, true);
    assert.ok(firstData.sessionToken, "Must return minted session token");

    // Assert that secure session cookies are set
    const setCookieHeader = firstRes.headers.get("set-cookie") || "";
    assert.ok(
      setCookieHeader.includes(REMOTE_SESSION_COOKIE_NAME) ||
        setCookieHeader.includes(FALLBACK_REMOTE_SESSION_COOKIE_NAME),
      "Must set remote session cookie in response headers"
    );
    assert.ok(setCookieHeader.toLowerCase().includes("httponly"), "Session cookie must be HttpOnly");
    assert.ok(setCookieHeader.toLowerCase().includes("samesite=strict"), "Session cookie must enforce SameSite=Strict");

    // Second request: Attacker replays same bootstrap token
    const replayClaimReq = new NextRequest(
      `https://agent-gateway.trycloudflare.com/api/tunnel/claim?token=${validToken}`,
      {
        headers: {
          host: "agent-gateway.trycloudflare.com",
          accept: "application/json",
        },
      }
    );

    const replayRes = await claimRouteGet(replayClaimReq);
    assert.equal(replayRes.status, 401, "Replayed token must be rejected with 401 Unauthorized");

    const replayData = await replayRes.json();
    assert.equal(replayData.ok, false);
    assert.ok(
      replayData.error.toLowerCase().includes("consumed"),
      "Error must identify token as already consumed"
    );
  });

  // ───────────────────────────────────────────────────────────────────────────
  // 3. Bootstrap Token Expiry
  // ───────────────────────────────────────────────────────────────────────────
  test("3. Bootstrap Token Expiry: Rejects expired bootstrap tokens with 401 Unauthorized", async () => {
    // Mint token with negative TTL to simulate immediate expiration
    const expiredRecord = service.mintBootstrapToken(-1);

    const expiredReq = new NextRequest(
      `https://agent-gateway.trycloudflare.com/api/tunnel/claim?token=${expiredRecord.token}`,
      {
        headers: {
          host: "agent-gateway.trycloudflare.com",
          accept: "application/json",
        },
      }
    );

    const res = await claimRouteGet(expiredReq);
    assert.equal(res.status, 401, "Expired token must be rejected with 401 Unauthorized");

    const data = await res.json();
    assert.equal(data.ok, false);
    assert.ok(
      data.error.toLowerCase().includes("expired"),
      "Error must specify that token has expired"
    );
  });

  // ───────────────────────────────────────────────────────────────────────────
  // 4. Process Lifecycle Termination
  // ───────────────────────────────────────────────────────────────────────────
  test("4. Process Lifecycle Termination: Terminates child processes cleanly without leaving zombie processes", async () => {
    // Spawn a monitored long-running child process
    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
      stdio: "ignore",
      windowsHide: true,
    });

    const pid = child.pid;
    assert.ok(pid && pid > 0, "Child PID must be valid");
    assert.equal(service.isProcessAlive(pid), true, "Child process must be running");

    // Execute supervisor cross-platform termination routine
    await service.killProcessTree(pid);

    // Allow process cleanup to complete
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(service.isProcessAlive(pid), false, "Process tree must be completely terminated");
  });

  // ───────────────────────────────────────────────────────────────────────────
  // 5. Stale PID Recovery
  // ───────────────────────────────────────────────────────────────────────────
  test("5. Stale PID Recovery: Detects and kills lingering dead/stale PID from ungraceful crash", async () => {
    const lockfilePath = path.join(process.cwd(), ".cloudflared.pid");

    // Spawn an orphaned child process to simulate previous crash
    const orphanChild = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
      stdio: "ignore",
      windowsHide: true,
    });

    const orphanPid = orphanChild.pid;
    assert.ok(orphanPid && orphanPid > 0);
    assert.equal(service.isProcessAlive(orphanPid), true, "Orphan process must be active initially");

    // Write orphan PID to lockfile as if left by an ungraceful shutdown
    fs.writeFileSync(lockfilePath, orphanPid.toString(), "utf-8");
    assert.equal(fs.existsSync(lockfilePath), true);

    // Trigger stale PID cleanup routine
    const cleaned = service.cleanupStalePidSync();
    assert.equal(cleaned, true, "Must return true indicating stale PID was cleaned up");

    // Allow OS process termination to settle
    await new Promise((r) => setTimeout(r, 300));

    // Verify orphan was killed and lockfile was purged
    assert.equal(service.isProcessAlive(orphanPid), false, "Lingering stale PID must be terminated");
    assert.equal(fs.existsSync(lockfilePath), false, "Lockfile must be cleared");
  });

  // ───────────────────────────────────────────────────────────────────────────
  // 6. Header Spoofing & Loopback Bypass Protection
  // ───────────────────────────────────────────────────────────────────────────
  test("6. Header Spoofing Defense: Blocks requests via trycloudflare.com forging X-Real-IP or X-Forwarded-For as 127.0.0.1", () => {
    const edgeHost = "spoof-target.trycloudflare.com";

    // Attacker crafts headers attempting to disguise external Cloudflare request as local loopback
    const spoofedReq = new NextRequest(`https://${edgeHost}/api/system`, {
      headers: {
        host: edgeHost,
        "x-forwarded-host": edgeHost,
        "x-real-ip": "127.0.0.1",
        "x-forwarded-for": "127.0.0.1, 192.168.1.1",
      },
    });

    const res = middleware(spoofedReq);
    assert.equal(res.status, 403, "Must block spoofed loopback requests arriving from external tunnel host");
  });

  // ───────────────────────────────────────────────────────────────────────────
  // 7. Cryptographic Tampering Defense
  // ───────────────────────────────────────────────────────────────────────────
  test("7. Tamper-Proof Cryptographic Verification: Detects and rejects altered session cookie payload or signature", () => {
    // Mint legitimate session
    const legitimate = mintRemoteSession({ role: "remote-controller" });
    const verifiedValid = verifyRemoteSessionToken(legitimate.sessionToken);
    assert.equal(verifiedValid.valid, true, "Legitimate token must verify successfully");

    // Attack 1: Modify signature portion
    const parts = legitimate.sessionToken.split(".");
    const corruptedSig = parts[0] + ".tamperedSignature";
    const verifiedCorruptSig = verifyRemoteSessionToken(corruptedSig);
    assert.equal(verifiedCorruptSig.valid, false, "Must reject tampered HMAC signature");

    // Attack 2: Test altered payload with old signature
    const fakePayload = Buffer.from(JSON.stringify({ ...verifiedValid.payload, role: "admin" })).toString("base64url");
    const privilegeEscalationAttempt = fakePayload + "." + parts[1];
    const verifiedTamperedPayload = verifyRemoteSessionToken(privilegeEscalationAttempt);
    assert.equal(verifiedTamperedPayload.valid, false, "Must reject altered payload with mismatched signature");
  });

  // ───────────────────────────────────────────────────────────────────────────
  // 8. Authenticated Edge Ingress with Security Headers
  // ───────────────────────────────────────────────────────────────────────────
  test("8. Authenticated Edge Ingress: Allows valid session cookie through and injects hardening headers", () => {
    const edgeHost = "secure-mobile.trycloudflare.com";
    const session = mintRemoteSession({ role: "remote-controller" });

    // Request to /remote containing valid encrypted session cookie
    const authenticatedReq = new NextRequest(`https://${edgeHost}/remote`, {
      headers: {
        host: edgeHost,
        "x-forwarded-host": edgeHost,
        cookie: `${REMOTE_SESSION_COOKIE_NAME}=${session.sessionToken}`,
      },
    });

    const res = middleware(authenticatedReq);
    assert.equal(res.status, 200, "Authenticated request must be permitted");

    // Verify edge security headers injected by middleware
    assert.equal(res.headers.get("X-Frame-Options"), "DENY");
    assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
    assert.equal(res.headers.get("Referrer-Policy"), "no-referrer");
    assert.ok(
      res.headers.get("Content-Security-Policy")?.includes("default-src 'self'"),
      "Must enforce restrictive Content Security Policy"
    );
  });

  // ───────────────────────────────────────────────────────────────────────────
  // 9. Tunnel Control Surface API (Toggle & Status)
  // ───────────────────────────────────────────────────────────────────────────
  test("9. Tunnel API Surface: /api/tunnel/toggle and /api/tunnel/status return synchronized telemetry", async () => {
    // Query status route
    const statusReq = new NextRequest("http://127.0.0.1:3000/api/tunnel/status", {
      headers: { host: "127.0.0.1:3000" },
    });
    const statusRes = await statusRouteGet(statusReq);
    assert.equal(statusRes.status, 200);

    const statusData = await statusRes.json();
    assert.ok(statusData.state);
    assert.equal(typeof statusData.ok, "boolean");

    // Test token regeneration. Tunnel management requires the loopback peer
    // stamp that server.mjs sets from the real TCP socket, so the fixture must
    // simulate it like every other loopback-authenticated request.
    const regenReq = new NextRequest("http://127.0.0.1:3000/api/tunnel/toggle", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        host: "127.0.0.1:3000",
        "x-agentic-peer-address": "127.0.0.1",
      },
      body: JSON.stringify({ action: "regenerate_token" }),
    });
    const regenRes = await toggleRoutePost(regenReq);
    assert.equal(regenRes.status, 200);

    const regenData = await regenRes.json();
    assert.ok(regenData.tokenExpiresAt);
  });
});
