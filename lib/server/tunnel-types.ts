/**
 * Tunnel Subsystem Type Definitions
 * Strict types for Cloudflare Quick Tunnel supervisor, cryptographic tokens,
 * session minting, and edge middleware ingress contracts.
 */

export type TunnelState = "STOPPED" | "STARTING" | "READY" | "FAILED" | "TERMINATING";

export interface TunnelConfig {
  port: number;
  host: string;
  binaryPath?: string;
  startupTimeoutMs: number;
  pidFilePath: string;
  sessionTtlSeconds: number;
  bootstrapTokenTtlSeconds: number;
}

export interface BootstrapTokenRecord {
  tokenId: string;
  token: string;
  deviceId: string | null;
  ipFingerprint: string | null;
  createdAt: number;
  expiresAt: number;
  consumed: boolean;
  consumedAt?: number;
}

export interface RemoteSessionPayload {
  sessionId: string;
  deviceId: string;
  role: "admin" | "operator" | "remote-controller";
  createdAt: number;
  expiresAt: number;
  ipFingerprint?: string;
  userAgentHash?: string;
}

export interface TunnelStatusResponse {
  ok: boolean;
  state: TunnelState;
  publicUrl: string | null;
  publicHost: string | null;
  bootstrapUrl: string | null;
  tokenExpiresAt: number | null;
  tokenTtlRemainingMs: number | null;
  isClaimed: boolean;
  activeSessionsCount: number;
  pid: number | null;
  uptimeSeconds: number | null;
  lastError: string | null;
}

export type TunnelEventType =
  | "state_change"
  | "url_assigned"
  | "token_minted"
  | "token_claimed"
  | "error"
  | "process_exit";

export interface TunnelLifecycleEvent {
  type: TunnelEventType;
  timestamp: number;
  state: TunnelState;
  details?: Record<string, unknown>;
}

export interface ClaimTokenResult {
  ok: boolean;
  sessionToken?: string;
  cookieName?: string;
  cookieValue?: string;
  cookieHeader?: string;
  redirectUrl?: string;
  error?: string;
  errorCode?: "TOKEN_NOT_FOUND" | "TOKEN_ALREADY_CONSUMED" | "TOKEN_EXPIRED" | "INTERNAL_ERROR";
}
