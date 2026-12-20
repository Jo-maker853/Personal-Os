import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { EventEmitter } from "node:events";
import {
  generateBootstrapTokenRecord,
  mintRemoteSession,
  rotateTunnelSecret,
} from "./tunnel-crypto";
import type {
  TunnelConfig,
  TunnelState,
  BootstrapTokenRecord,
  RemoteSessionPayload,
  TunnelStatusResponse,
  TunnelLifecycleEvent,
  ClaimTokenResult,
} from "./tunnel-types";

const DEFAULT_CONFIG: TunnelConfig = {
  port: 3000,
  host: "127.0.0.1",
  startupTimeoutMs: 30000,
  pidFilePath: path.join(process.cwd(), ".cloudflared.pid"),
  sessionTtlSeconds: 86400, // 24 hours
  bootstrapTokenTtlSeconds: 300, // 5 minutes
};

const CLOUDFLARE_URL_REGEX = /(https:\/\/[a-zA-Z0-9-]+\.trycloudflare\.com)/i;

/**
 * TunnelService - Process Supervisor & Cryptographic Access Controller
 * Singleton managing child process execution, zero-orphan process lifecycle,
 * stream regex matching, PID lockfile safety, and one-time bootstrap handshakes.
 */
export class TunnelService extends EventEmitter {
  private static instance: TunnelService | null = null;

  private config: TunnelConfig;
  private state: TunnelState = "STOPPED";
  private publicUrl: string | null = null;
  private publicHost: string | null = null;
  private childProcess: ChildProcess | null = null;
  private pid: number | null = null;
  private startTime: number | null = null;
  private lastError: string | null = null;

  // Active bootstrap tokens & remote sessions
  private bootstrapTokens: Map<string, BootstrapTokenRecord> = new Map();
  private activeBootstrapToken: BootstrapTokenRecord | null = null;
  private activeSessions: Map<string, RemoteSessionPayload> = new Map();

  // Startup timeout handle
  private startupTimer: NodeJS.Timeout | null = null;

  // Track if process-wide lifecycle hooks have been registered
  private static hooksInstalled = false;

  private constructor(config?: Partial<TunnelConfig>) {
    super();
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.installLifecycleHooks();
    this.cleanupStalePidSync();
  }

  /**
   * Returns the singleton instance of TunnelService.
   */
  public static getInstance(config?: Partial<TunnelConfig>): TunnelService {
    if (!TunnelService.instance) {
      TunnelService.instance = new TunnelService(config);
    } else if (config) {
      TunnelService.instance.config = { ...TunnelService.instance.config, ...config };
    }
    return TunnelService.instance;
  }

  /**
   * Resets singleton for test isolation.
   */
  public static resetInstanceForTesting(): void {
    if (TunnelService.instance) {
      try {
        TunnelService.instance.stopSync();
      } catch {}
      TunnelService.instance = null;
    }
  }

  /**
   * Dynamically locates cloudflared binary across Windows, Linux, and macOS.
   */
  public discoverBinary(): string | null {
    if (this.config.binaryPath && fs.existsSync(/*turbopackIgnore: true*/ this.config.binaryPath)) {
      return this.config.binaryPath;
    }

    if (process.env.CLOUDFLARED_PATH && fs.existsSync(/*turbopackIgnore: true*/ process.env.CLOUDFLARED_PATH)) {
      return process.env.CLOUDFLARED_PATH;
    }

    if (process.env.CLOUDFLARE_TUNNEL_BIN && fs.existsSync(/*turbopackIgnore: true*/ process.env.CLOUDFLARE_TUNNEL_BIN)) {
      return process.env.CLOUDFLARE_TUNNEL_BIN;
    }

    const homeDir = process.env.USERPROFILE || process.env.HOME || "";
    const isWindows = process.platform === "win32";
    const binName = isWindows ? "cloudflared.exe" : "cloudflared";

    const candidatePaths: string[] = [
      path.join(homeDir, ".9router", "bin", binName),
      path.join(process.cwd(), "bin", binName),
    ];

    if (isWindows) {
      candidatePaths.push(
        "C:\\Program Files\\cloudflared\\cloudflared.exe",
        "C:\\Program Files (x86)\\cloudflared\\cloudflared.exe",
        "C:\\ProgramData\\chocolatey\\bin\\cloudflared.exe",
        path.join(homeDir, "scoop", "shims", "cloudflared.exe"),
        path.join(homeDir, "AppData", "Local", "Microsoft", "WinGet", "Links", "cloudflared.exe")
      );
    } else {
      candidatePaths.push(
        "/usr/local/bin/cloudflared",
        "/usr/bin/cloudflared",
        "/opt/homebrew/bin/cloudflared",
        "/bin/cloudflared"
      );
    }

    for (const candidate of candidatePaths) {
      try {
        if (candidate && fs.existsSync(/*turbopackIgnore: true*/ candidate)) {
          return candidate;
        }
      } catch {}
    }

    return null;
  }

  /**
   * Sets binary path explicitly.
   */
  public setBinaryPath(p: string): void {
    this.config.binaryPath = p;
  }

  /**
   * Checks if a process with given PID is currently active.
   */
  public isProcessAlive(pid: number): boolean {
    try {
      // Sending signal 0 checks for process existence without killing it
      process.kill(pid, 0);
      return true;
    } catch (err: unknown) {
      const nodeErr = err as { code?: string };
      return nodeErr.code === "EPERM"; // Process exists but lacks permission to signal
    }
  }

  /**
   * Cross-platform child process tree termination.
   */
  public async killProcessTree(pid: number): Promise<void> {
    if (!pid || !this.isProcessAlive(pid)) return;

    if (process.platform === "win32") {
      await new Promise<void>((resolve) => {
        const killer = spawn("taskkill", ["/pid", pid.toString(), "/f", "/t"], {
          windowsHide: true,
          stdio: "ignore",
        });
        killer.on("close", () => resolve());
        killer.on("error", () => resolve());
      });
    } else {
      try {
        process.kill(-pid, "SIGTERM");
      } catch {
        try {
          process.kill(pid, "SIGTERM");
        } catch {}
      }

      // Wait up to 3 seconds, then force kill if still alive
      await new Promise((r) => setTimeout(r, 500));
      if (this.isProcessAlive(pid)) {
        try {
          process.kill(-pid, "SIGKILL");
        } catch {
          try {
            process.kill(pid, "SIGKILL");
          } catch {}
        }
      }
    }
  }

  /**
   * Synchronous process kill for shutdown hooks and stale PID recovery.
   */
  public killProcessSync(pid: number): void {
    if (!pid || !this.isProcessAlive(pid)) return;

    if (process.platform === "win32") {
      try {
        execFileSync("taskkill", ["/pid", pid.toString(), "/f", "/t"], {
          stdio: "ignore",
          windowsHide: true,
        });
      } catch {}
    } else {
      try {
        process.kill(-pid, "SIGKILL");
      } catch {
        try {
          process.kill(pid, "SIGKILL");
        } catch {}
      }
    }
  }

  /**
   * Reads PID lockfile if it exists.
   */
  public readPidLock(): number | null {
    try {
      if (fs.existsSync(this.config.pidFilePath)) {
        const content = fs.readFileSync(this.config.pidFilePath, "utf-8").trim();
        const pid = parseInt(content, 10);
        return !isNaN(pid) && pid > 0 ? pid : null;
      }
    } catch {}
    return null;
  }

  /**
   * Writes PID lockfile.
   */
  public writePidLock(pid: number): void {
    try {
      fs.writeFileSync(this.config.pidFilePath, pid.toString(), "utf-8");
    } catch (err) {
      console.error("[TunnelService] Failed to write PID lockfile:", err);
    }
  }

  /**
   * Removes PID lockfile.
   */
  public clearPidLock(): void {
    try {
      if (fs.existsSync(this.config.pidFilePath)) {
        fs.unlinkSync(this.config.pidFilePath);
      }
    } catch {}
  }

  /**
   * Stale PID recovery: detects dead or lingering processes from previous ungraceful crashes.
   */
  public cleanupStalePidSync(): boolean {
    const stalePid = this.readPidLock();
    if (!stalePid) return false;

    if (this.isProcessAlive(stalePid)) {
      console.warn(`[TunnelService] Stale cloudflared PID ${stalePid} detected. Terminating...`);
      this.killProcessSync(stalePid);
    }
    this.clearPidLock();
    return true;
  }

  /**
   * Attaches graceful termination handlers to Node.js process lifecycle.
   */
  private installLifecycleHooks(): void {
    if (TunnelService.hooksInstalled) return;
    TunnelService.hooksInstalled = true;

    const cleanup = () => {
      if (TunnelService.instance && TunnelService.instance.pid) {
        TunnelService.instance.stopSync();
      }
    };

    process.once("SIGINT", () => {
      cleanup();
      process.exit(0);
    });

    process.once("SIGTERM", () => {
      cleanup();
      process.exit(0);
    });

    process.once("beforeExit", () => {
      cleanup();
    });

    process.on("uncaughtException", (err) => {
      console.error("[TunnelService] Uncaught exception, cleaning up tunnel:", err);
      cleanup();
      throw err;
    });
  }

  /**
   * Starts Cloudflare Quick Tunnel supervisor.
   */
  public async start(): Promise<TunnelStatusResponse> {
    if (this.state === "READY") {
      return this.getStatus();
    }
    if (this.state === "STARTING") {
      return this.getStatus();
    }

    // Step 1: Stale PID recovery
    this.cleanupStalePidSync();

    // Step 2: Binary discovery
    const binaryPath = this.discoverBinary();
    if (!binaryPath) {
      this.state = "FAILED";
      this.lastError = "cloudflared binary could not be found on the system.";
      this.emitLifecycleEvent("error", { error: this.lastError });
      return this.getStatus();
    }

    this.state = "STARTING";
    this.lastError = null;
    this.publicUrl = null;
    this.publicHost = null;
    this.emitLifecycleEvent("state_change", { state: "STARTING" });

    return new Promise<TunnelStatusResponse>((resolve) => {
      try {
        const localTarget = `http://${this.config.host}:${this.config.port}`;
        const args = ["tunnel", "--url", localTarget, "--no-autoupdate"];

        const child = spawn(binaryPath, args, {
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
        });

        this.childProcess = child;
        this.pid = child.pid || null;
        this.startTime = Date.now();

        if (this.pid) {
          this.writePidLock(this.pid);
        }

        // 30-Second Startup Timeout
        this.startupTimer = setTimeout(async () => {
          if (this.state === "STARTING") {
            this.lastError = "Connection timeout: Cloudflare Tunnel URL not resolved within 30s.";
            await this.stop();
            this.state = "FAILED";
            this.emitLifecycleEvent("error", { error: this.lastError });
            resolve(this.getStatus());
          }
        }, this.config.startupTimeoutMs);

        const handleDataStream = (data: Buffer) => {
          const text = data.toString("utf-8");
          const match = text.match(CLOUDFLARE_URL_REGEX);
          if (match && match[1] && this.state === "STARTING") {
            if (this.startupTimer) {
              clearTimeout(this.startupTimer);
              this.startupTimer = null;
            }

            this.publicUrl = match[1];
            try {
              this.publicHost = new URL(this.publicUrl).host;
            } catch {
              this.publicHost = this.publicUrl.replace(/^https?:\/\//i, "");
            }

            this.state = "READY";
            this.mintBootstrapToken();

            this.emitLifecycleEvent("url_assigned", {
              url: this.publicUrl,
              host: this.publicHost,
            });
            this.emitLifecycleEvent("state_change", { state: "READY" });

            resolve(this.getStatus());
          }
        };

        child.stdout?.on("data", handleDataStream);
        child.stderr?.on("data", handleDataStream);

        child.on("error", (err) => {
          if (this.startupTimer) clearTimeout(this.startupTimer);
          this.lastError = err.message;
          this.state = "FAILED";
          this.clearPidLock();
          this.emitLifecycleEvent("error", { error: err.message });
          resolve(this.getStatus());
        });

        child.on("exit", (code, signal) => {
          if (this.startupTimer) clearTimeout(this.startupTimer);
          const wasTerminating = this.state === "TERMINATING";
          this.clearPidLock();
          this.childProcess = null;
          this.pid = null;

          if (wasTerminating) {
            this.state = "STOPPED";
          } else {
            this.state = "FAILED";
            this.lastError = `Tunnel process exited unexpectedly (code: ${code}, signal: ${signal})`;
          }

          this.revokeRemoteSessions();

          this.emitLifecycleEvent("process_exit", { code, signal });
          this.emitLifecycleEvent("state_change", { state: this.state });
          // Resolve the pending start() so awaiters (e.g. the toggle API) never
          // hang when cloudflared dies before announcing a URL. Resolving an
          // already-settled promise is a no-op.
          resolve(this.getStatus());
        });
      } catch (err: unknown) {
        if (this.startupTimer) clearTimeout(this.startupTimer);
        const msg = err instanceof Error ? err.message : "Failed to spawn tunnel process.";
        this.lastError = msg;
        this.state = "FAILED";
        this.clearPidLock();
        resolve(this.getStatus());
      }
    });
  }

  /**
   * Gracefully stops the tunnel process.
   */
  public async stop(): Promise<TunnelStatusResponse> {
    if (this.state === "STOPPED") {
      this.revokeRemoteSessions();
      return this.getStatus();
    }

    this.state = "TERMINATING";
    this.emitLifecycleEvent("state_change", { state: "TERMINATING" });

    if (this.startupTimer) {
      clearTimeout(this.startupTimer);
      this.startupTimer = null;
    }

    const currentPid = this.pid || this.readPidLock();
    if (currentPid) {
      await this.killProcessTree(currentPid);
    }

    this.clearPidLock();
    this.childProcess = null;
    this.pid = null;
    this.publicUrl = null;
    this.publicHost = null;
    this.activeBootstrapToken = null;
    this.revokeRemoteSessions();
    this.state = "STOPPED";

    this.emitLifecycleEvent("state_change", { state: "STOPPED" });
    return this.getStatus();
  }

  /**
   * Synchronous stop for process exit handlers.
   */
  public stopSync(): void {
    if (this.startupTimer) {
      clearTimeout(this.startupTimer);
      this.startupTimer = null;
    }

    const currentPid = this.pid || this.readPidLock();
    if (currentPid) {
      this.killProcessSync(currentPid);
    }

    this.clearPidLock();
    this.childProcess = null;
    this.pid = null;
    this.publicUrl = null;
    this.publicHost = null;
    this.activeBootstrapToken = null;
    this.revokeRemoteSessions();
    this.state = "STOPPED";
  }

  /** Invalidates signed cookies and outstanding pairing links after shutdown. */
  private revokeRemoteSessions(): void {
    rotateTunnelSecret();
    this.activeSessions.clear();
    for (const token of this.bootstrapTokens.values()) token.consumed = true;
    this.activeBootstrapToken = null;
  }

  /**
   * Mints a fresh 256-bit bootstrap token for mobile QR code scanning.
   */
  public mintBootstrapToken(ttlSeconds: number = this.config.bootstrapTokenTtlSeconds): BootstrapTokenRecord {
    // Invalidate any previous unconsumed active token
    if (this.activeBootstrapToken && !this.activeBootstrapToken.consumed) {
      this.activeBootstrapToken.consumed = true;
    }

    const record = generateBootstrapTokenRecord(ttlSeconds);
    this.bootstrapTokens.set(record.token, record);
    this.activeBootstrapToken = record;

    this.emitLifecycleEvent("token_minted", {
      tokenId: record.tokenId,
      expiresAt: record.expiresAt,
    });

    return record;
  }

  /**
   * Consumes single-use bootstrap token and exchanges it for a secure session.
   */
  public consumeBootstrapToken(
    token: string,
    clientIp?: string,
    userAgent?: string,
    isSecure: boolean = true
  ): ClaimTokenResult {
    if (!token || typeof token !== "string") {
      return {
        ok: false,
        errorCode: "TOKEN_NOT_FOUND",
        error: "Bootstrap token is required.",
      };
    }

    const record = this.bootstrapTokens.get(token);
    if (!record) {
      return {
        ok: false,
        errorCode: "TOKEN_NOT_FOUND",
        error: "Invalid or unrecognized bootstrap token.",
      };
    }

    if (record.consumed) {
      return {
        ok: false,
        errorCode: "TOKEN_ALREADY_CONSUMED",
        error: "Bootstrap token has already been consumed.",
      };
    }

    if (Date.now() > record.expiresAt) {
      return {
        ok: false,
        errorCode: "TOKEN_EXPIRED",
        error: "Bootstrap token has expired.",
      };
    }

    // Atomically invalidate token
    record.consumed = true;
    record.consumedAt = Date.now();
    if (this.activeBootstrapToken?.tokenId === record.tokenId) {
      this.activeBootstrapToken = null;
    }

    // Mint authenticated remote session
    const session = mintRemoteSession({
      deviceId: record.deviceId || undefined,
      role: "remote-controller",
      ipFingerprint: record.ipFingerprint || undefined,
      userAgent,
      isSecure,
    });

    this.activeSessions.set(session.payload.sessionId, session.payload);

    this.emitLifecycleEvent("token_claimed", {
      tokenId: record.tokenId,
      sessionId: session.payload.sessionId,
    });

    return {
      ok: true,
      sessionToken: session.sessionToken,
      cookieName: session.cookieName,
      cookieValue: session.cookieValue,
      cookieHeader: session.cookieHeader,
      redirectUrl: "/remote",
    };
  }

  /**
   * Returns current active, unconsumed bootstrap URL for QR code display.
   *
   * If the active token has merely expired (not been consumed), a fresh token
   * is minted in its place so the dashboard QR self-refreshes on the next
   * status poll instead of going dead until someone clicks Regenerate. A
   * consumed token stays consumed: the single-use claim state is preserved.
   */
  public getActiveBootstrapUrl(): string | null {
    if (!this.publicUrl) return null;
    if (!this.activeBootstrapToken) return null;
    if (this.activeBootstrapToken.consumed) return null;
    if (Date.now() > this.activeBootstrapToken.expiresAt) {
      this.mintBootstrapToken();
    }

    const token = this.activeBootstrapToken;
    return `${this.publicUrl}/api/tunnel/claim?token=${token.token}`;
  }

  /**
   * Returns public tunnel hostname if active.
   */
  public getPublicHost(): string | null {
    return this.publicHost;
  }

  /**
   * Read-only view of the connection-relevant configuration for diagnostics.
   */
  public get diagnosticsConfig(): {
    host: string;
    port: number;
    startupTimeoutMs: number;
    bootstrapTokenTtlSeconds: number;
  } {
    return {
      host: this.config.host,
      port: this.config.port,
      startupTimeoutMs: this.config.startupTimeoutMs,
      bootstrapTokenTtlSeconds: this.config.bootstrapTokenTtlSeconds,
    };
  }

  /**
   * Simulates assigned tunnel URL (used for testing or mock environments).
   */
  public simulateUrlAssignment(url: string): void {
    this.publicUrl = url;
    try {
      this.publicHost = new URL(url).host;
    } catch {
      this.publicHost = url.replace(/^https?:\/\//i, "");
    }
    this.state = "READY";
    this.mintBootstrapToken();
    this.emitLifecycleEvent("url_assigned", { url, host: this.publicHost });
    this.emitLifecycleEvent("state_change", { state: "READY" });
  }

  /**
   * Aggregates telemetry and status of the tunnel subsystem.
   */
  public getStatus(): TunnelStatusResponse {
    const bootstrapUrl = this.getActiveBootstrapUrl();
    const tokenExpiresAt = this.activeBootstrapToken ? this.activeBootstrapToken.expiresAt : null;
    const tokenTtlRemainingMs = tokenExpiresAt ? Math.max(0, tokenExpiresAt - Date.now()) : null;
    const isClaimed = this.activeSessions.size > 0;
    const uptimeSeconds = this.startTime ? Math.floor((Date.now() - this.startTime) / 1000) : null;

    return {
      ok: this.state === "READY",
      state: this.state,
      publicUrl: this.publicUrl,
      publicHost: this.publicHost,
      bootstrapUrl,
      tokenExpiresAt,
      tokenTtlRemainingMs,
      isClaimed,
      activeSessionsCount: this.activeSessions.size,
      pid: this.pid,
      uptimeSeconds,
      lastError: this.lastError,
    };
  }

  private emitLifecycleEvent(type: TunnelLifecycleEvent["type"], details?: Record<string, unknown>): void {
    const event: TunnelLifecycleEvent = {
      type,
      timestamp: Date.now(),
      state: this.state,
      details,
    };
    this.emit(type, event);
    this.emit("event", event);
  }
}
