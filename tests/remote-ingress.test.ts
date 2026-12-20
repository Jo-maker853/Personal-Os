import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { proxy } from "../proxy";
import { TunnelService } from "../lib/server/tunnel-service";
import {
  REMOTE_SESSION_COOKIE_NAME,
  mintRemoteSession,
  verifyRemoteSessionToken,
} from "../lib/server/tunnel-crypto";
import { POST as toggleTunnel } from "../app/api/tunnel/toggle/route";
import { GET as tunnelStatus } from "../app/api/tunnel/status/route";

const publicHost = "phone.trycloudflare.com";

test("public ingress cannot be disguised with a forwarded LAN host", () => {
  const request = new NextRequest(`https://${publicHost}/api/system`, {
    headers: { host: publicHost, "x-forwarded-host": "127.0.0.1:3000" },
  });
  assert.equal(proxy(request).status, 403);

  const reversed = new NextRequest(`http://127.0.0.1:3000/api/system`, {
    headers: { host: "127.0.0.1:3000", "x-forwarded-host": publicHost },
  });
  assert.equal(proxy(reversed).status, 403);
});

test("public ingress rejects malformed and non-HTTPS Origins without throwing", () => {
  const session = mintRemoteSession({});
  for (const origin of ["%", `http://${publicHost}`]) {
    const request = new NextRequest(`https://${publicHost}/api/system`, {
      method: "POST",
      headers: {
        host: publicHost,
        origin,
        cookie: `${REMOTE_SESSION_COOKIE_NAME}=${session.sessionToken}`,
      },
    });
    assert.equal(proxy(request).status, 403);
  }
});

test("tunnel stop revokes issued session cookies and clears session status", async () => {
  const service = TunnelService.getInstance();
  service.simulateUrlAssignment(`https://${publicHost}`);
  const token = service.getActiveBootstrapUrl()!.split("token=")[1];
  const claim = service.consumeBootstrapToken(token);
  assert.equal(claim.ok, true);
  assert.equal(verifyRemoteSessionToken(claim.sessionToken!).valid, true);

  await service.stop();

  assert.equal(verifyRemoteSessionToken(claim.sessionToken!).valid, false);
  assert.equal(service.getStatus().activeSessionsCount, 0);
});

test("separate processes share tunnel verification and observe revocation", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "agentic-tunnel-key-"));
  const script = `
    import { mintRemoteSession, verifyRemoteSessionToken, rotateTunnelSecret } from './lib/server/tunnel-crypto.ts';
    const [action, token] = process.argv.slice(1);
    if (action === 'mint') console.log(mintRemoteSession({}).sessionToken);
    if (action === 'verify') console.log(verifyRemoteSessionToken(token).valid);
    if (action === 'rotate') rotateTunnelSecret();
  `;
  const run = (action: string, token = "") => execFileSync(process.execPath,
    ["--import", "tsx", "--input-type=module", "-e", script, action, token],
    { cwd: process.cwd(), env: { ...process.env, CONTROL_CENTER_DATA_DIR: directory }, encoding: "utf8" }).trim();
  try {
    const token = run("mint");
    assert.equal(run("verify", token), "true");
    run("rotate");
    assert.equal(run("verify", token), "false");
  } finally {
    if (path.resolve(directory).startsWith(`${path.resolve(os.tmpdir())}${path.sep}`) &&
        path.basename(directory).startsWith("agentic-tunnel-key-")) {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  }
});

test("direct public tunnel management routes reject forged cookies", async () => {
  const headers = { host: publicHost, cookie: `${REMOTE_SESSION_COOKIE_NAME}=forged` };
  const status = await tunnelStatus(new NextRequest(`https://${publicHost}/api/tunnel/status`, { headers }));
  assert.equal(status.status, 403);
  const toggle = await toggleTunnel(new NextRequest(`https://${publicHost}/api/tunnel/toggle`, {
    method: "POST",
    headers: { ...headers, origin: `https://${publicHost}` },
    body: JSON.stringify({ action: "regenerate_token" }),
  }));
  assert.equal(toggle.status, 403);
});

test("authenticated public status hides pairing link and cannot control tunnel", async () => {
  const service = TunnelService.getInstance();
  service.simulateUrlAssignment(`https://${publicHost}`);
  const session = mintRemoteSession({});
  const headers = { host: publicHost, cookie: `${REMOTE_SESSION_COOKIE_NAME}=${session.sessionToken}` };

  const status = await tunnelStatus(new NextRequest(`https://${publicHost}/api/tunnel/status`, { headers }));
  assert.equal(status.status, 200);
  assert.equal((await status.json()).bootstrapUrl, null);

  const toggle = await toggleTunnel(new NextRequest(`https://${publicHost}/api/tunnel/toggle`, {
    method: "POST",
    headers: { ...headers, origin: `https://${publicHost}` },
    body: JSON.stringify({ action: "regenerate_token" }),
  }));
  assert.equal(toggle.status, 403);
  assert.equal(service.getStatus().state, "READY");
  service.stopSync();
});
