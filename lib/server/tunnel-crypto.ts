import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  BootstrapTokenRecord,
  RemoteSessionPayload,
} from "./tunnel-types";

export const REMOTE_SESSION_COOKIE_NAME = "__Host-AgentOS-Remote-Session";
export const FALLBACK_REMOTE_SESSION_COOKIE_NAME = "AgentOS-Remote-Session";

/** Inspect every visible host so forwarded metadata cannot disguise public ingress. */
export function getPublicTunnelHost(request: { url: string; headers: Headers }): string | null {
  const hosts = [request.headers.get("host"), new URL(request.url).host, request.headers.get("x-forwarded-host")];
  for (const value of hosts) {
    if (!value || !/^[a-z0-9.:\[\]-]+$/i.test(value)) continue;
    try {
      const parsed = new URL(`http://${value}`);
      if (parsed.hostname.toLowerCase().endsWith(".trycloudflare.com")) return parsed.host.toLowerCase();
    } catch {
      continue;
    }
  }
  return null;
}

type TunnelKeyState = { version: 1; secret: string; epoch: string };

function tunnelKeyPath(): string {
  const configured = process.env.CONTROL_CENTER_DATA_DIR?.trim();
  if (configured && !path.isAbsolute(configured)) throw new Error("CONTROL_CENTER_DATA_DIR must be an absolute path.");
  const defaultDirectory = process.platform === "darwin"
    ? path.join(os.homedir(), "Library", "Application Support", "Control Center")
    : process.platform === "win32"
      ? path.join(process.env.LOCALAPPDATA || process.env.APPDATA || os.homedir(), "Control Center")
      : path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share"), "control-center");
  const legacy = path.join(process.cwd(), ".control-center");
  return path.join(configured || (fs.existsSync(legacy) ? legacy : defaultDirectory), "tunnel-key-state.json");
}

function newTunnelKeyState(secret?: string): TunnelKeyState {
  return {
    version: 1,
    secret: secret ? crypto.createHash("sha256").update(secret).digest("hex") : crypto.randomBytes(32).toString("hex"),
    epoch: crypto.randomBytes(32).toString("hex"),
  };
}

function readTunnelKeyState(create = false): TunnelKeyState {
  const file = tunnelKeyPath();
  if (create) {
    const directory = path.dirname(file);
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    try {
      fs.writeFileSync(file, JSON.stringify(newTunnelKeyState()), { flag: "wx", mode: 0o600 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  const state = JSON.parse(fs.readFileSync(file, "utf8")) as TunnelKeyState;
  if (state.version !== 1 || !/^[a-f0-9]{64}$/i.test(state.secret) || !/^[a-f0-9]{64}$/i.test(state.epoch)) {
    throw new Error("Invalid tunnel key state.");
  }
  return state;
}

function signingSecret(state: TunnelKeyState): string {
  const configured = process.env.AGENTIC_TUNNEL_SECRET || process.env.AGENTIC_SESSION_SECRET;
  return computeHmacSha256(configured ? `${configured}:${state.secret}` : state.secret, state.epoch);
}

/**
 * Rotates the active tunnel signing key and invalidates every previously issued session.
 */
export function rotateTunnelSecret(newSecret?: string): string {
  const file = tunnelKeyPath();
  const directory = path.dirname(file);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const state = newTunnelKeyState(newSecret);
  const temporary = `${file}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(state), { flag: "wx", mode: 0o600 });
    fs.renameSync(temporary, file);
  } catch (error) {
    try { fs.unlinkSync(temporary); } catch {}
    throw error;
  }
  return signingSecret(state);
}

/**
 * Returns active signing secret.
 */
export function getActiveTunnelSecret(): string {
  return signingSecret(readTunnelKeyState(true));
}

/**
 * Base64URL encoding without padding
 */
export function toBase64Url(input: string | Buffer): string {
  const buf = typeof input === "string" ? Buffer.from(input, "utf-8") : input;
  return buf
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/**
 * Base64URL decoding to string
 */
export function fromBase64Url(input: string): string {
  let base64 = input.replace(/-/g, "+").replace(/_/g, "/");
  while (base64.length % 4) {
    base64 += "=";
  }
  return Buffer.from(base64, "base64").toString("utf-8");
}

/**
 * Constant-time string equality comparison preventing timing attacks.
 */
export function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf-8");
  const bufB = Buffer.from(b, "utf-8");
  if (bufA.length !== bufB.length) {
    // Perform dummy comparison to keep constant execution time
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Computes SHA-256 IP / User-Agent client fingerprint.
 */
export function computeIpFingerprint(ip: string, userAgent: string = ""): string {
  return crypto
    .createHash("sha256")
    .update(`${ip}:${userAgent}`)
    .digest("hex");
}

/**
 * Computes HMAC-SHA256 signature in Base64URL format.
 */
export function computeHmacSha256(secret: string, data: string): string {
  const hmac = crypto.createHmac("sha256", secret);
  hmac.update(data);
  return toBase64Url(hmac.digest());
}

/**
 * Generates a high-entropy 256-bit bootstrap token for Cloudflare tunnel QR pairing.
 */
export function generateBootstrapTokenRecord(
  ttlSeconds: number = 300,
  ipFingerprint: string | null = null
): BootstrapTokenRecord {
  const token = crypto.randomBytes(32).toString("hex");
  const tokenId = crypto.randomUUID();
  const now = Date.now();

  return {
    tokenId,
    token,
    deviceId: null,
    ipFingerprint,
    createdAt: now,
    expiresAt: now + ttlSeconds * 1000,
    consumed: false,
  };
}

/**
 * Mints an authenticated, tamper-proof remote session token with HMAC-SHA256 signature.
 */
export function mintRemoteSession(params: {
  deviceId?: string;
  role?: "admin" | "operator" | "remote-controller";
  ttlSeconds?: number;
  ipFingerprint?: string;
  userAgent?: string;
  isSecure?: boolean;
}): {
  sessionToken: string;
  payload: RemoteSessionPayload;
  cookieName: string;
  cookieValue: string;
  cookieHeader: string;
} {
  const now = Date.now();
  const ttl = (params.ttlSeconds ?? 86400) * 1000; // 24 hours default
  const sessionId = crypto.randomUUID();
  const deviceId = params.deviceId || `device_${crypto.randomBytes(8).toString("hex")}`;
  const userAgentHash = params.userAgent
    ? crypto.createHash("sha256").update(params.userAgent).digest("hex").slice(0, 16)
    : undefined;

  const payload: RemoteSessionPayload = {
    sessionId,
    deviceId,
    role: params.role || "remote-controller",
    createdAt: now,
    expiresAt: now + ttl,
    ipFingerprint: params.ipFingerprint,
    userAgentHash,
  };

  const payloadEncoded = toBase64Url(JSON.stringify(payload));
  const signature = computeHmacSha256(getActiveTunnelSecret(), payloadEncoded);
  const sessionToken = `${payloadEncoded}.${signature}`;

  const isSecure = params.isSecure !== false;
  const cookieName = isSecure ? REMOTE_SESSION_COOKIE_NAME : FALLBACK_REMOTE_SESSION_COOKIE_NAME;
  const maxAge = Math.floor(ttl / 1000);

  const cookieHeader = buildCookieString(cookieName, sessionToken, {
    isSecure,
    maxAge,
  });

  return {
    sessionToken,
    payload,
    cookieName,
    cookieValue: sessionToken,
    cookieHeader,
  };
}

/**
 * Builds standard secure Set-Cookie header value.
 */
export function buildCookieString(
  name: string,
  value: string,
  options: { isSecure?: boolean; maxAge?: number; path?: string } = {}
): string {
  const path = options.path || "/";
  const maxAge = options.maxAge ?? 86400;
  const isSecure = options.isSecure !== false;

  const parts = [
    `${name}=${value}`,
    `Path=${path}`,
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${maxAge}`,
  ];

  if (isSecure) {
    parts.push("Secure");
  }

  return parts.join("; ");
}

/**
 * Validates cryptographic authenticity and expiration of remote session token.
 */
export function verifyRemoteSessionToken(
  token: string
): { valid: boolean; payload?: RemoteSessionPayload; error?: string } {
  if (!token || typeof token !== "string") {
    return { valid: false, error: "Missing or invalid token format." };
  }

  const parts = token.split(".");
  if (parts.length !== 2) {
    return { valid: false, error: "Malformed session token." };
  }

  const [payloadEncoded, signature] = parts;

  // A retired key must never authenticate a cookie after tunnel revocation.
  let expectedSig: string;
  try {
    expectedSig = computeHmacSha256(signingSecret(readTunnelKeyState()), payloadEncoded);
  } catch {
    return { valid: false, error: "Tunnel key state is unavailable." };
  }
  if (!timingSafeStringEqual(signature, expectedSig)) {
    return { valid: false, error: "Invalid cryptographic signature." };
  }

  // Parse and validate payload
  try {
    const rawJson = fromBase64Url(payloadEncoded);
    const payload = JSON.parse(rawJson) as RemoteSessionPayload;

    if (!payload.sessionId || !payload.expiresAt) {
      return { valid: false, error: "Incomplete session payload." };
    }

    if (Date.now() > payload.expiresAt) {
      return { valid: false, error: "Session has expired." };
    }

    return { valid: true, payload };
  } catch {
    return { valid: false, error: "Invalid session payload JSON." };
  }
}
