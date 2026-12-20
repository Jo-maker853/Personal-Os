import { execFile, spawn } from "node:child_process";
import { currentExecutionSignal } from "@/lib/server/execution-context";
import { assertDesktopOwnership, trackDesktopOperation } from "@/lib/security/desktop-lease";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ControlSessionError } from "@/lib/security/control-session";
import { approvalProposalForTool } from "@/lib/server/action-broker";
import { isDuplicateAction } from "@/lib/server/action-dedupe";
import { listUiaElements, uiaInvoke, uiaSetValue, type UiaElementSnapshot } from "@/lib/server/uia-adapter";
import { captureUiaObservation, type UiaObservation } from "@/lib/server/uia-observation";
import {
  browserAgentClick,
  browserAgentNavigate,
  browserAgentScreenshot,
  browserAgentSnapshot,
  browserAgentType,
  launchBrowserAgent,
  type BrowserSnapshot,
} from "@/lib/server/browser-agent";
import "server-only";

import type { ToolResult } from "@/lib/jarvis-types";
import type { DeviceSnapshot, DesktopWindow } from "@/lib/computer-use-types";
import type { MediaAction, VolumeIntent } from "@/lib/device-intents";
import { clampVolume, parsePlayCommand, parseVolumeCommand } from "@/lib/device-intents";
import {
  getDeviceSnapshot,
  getVolumeStatus,
  setVolumeLevel,
  stepVolume,
  setMuted,
  sendMediaKey,
  takeScreenScreenshot,
  savePageAsPdf,
  openUrlInDefaultBrowser,
  openNewBrowserTab,
  executeShellCommand,
  type ShellCommandResult,
  launchApplication,
  listDesktopWindows,
  realMouseClick,
  realMouseScroll,
  realMouseMove,
  realMouseDrag,
  realTypeText,
  realPressHotkey,
  SystemBridgeError,
  findAndOpenFileOrFolder,
  openFolderInExplorer,
  minimizeAllWindows,
  listProcesses,
  killProcess,
} from "@/lib/server/system-bridge";
import type {
  ControlMediaArgs,
  ControlVolumeArgs,
  GetSystemStatusArgs,
  ListWindowsArgs,
  PlayMediaArgs,
  SavePagePdfArgs,
  TakeScreenshotArgs,
} from "@/lib/jarvis-types";

// Re-exported for the chat route's deterministic fast paths.
export { parsePlayCommand, parseVolumeCommand, parseMediaCommand } from "@/lib/device-intents";

// ---------------------------------------------------------------------------
// YouTube search → watch URL. The server fetches the public results page and
// lifts the first real videoId, so "play Hawayein" lands on the song itself,
// not a search page.
// ---------------------------------------------------------------------------

export type YouTubeMatch = { videoId: string; title: string } | null;

export function extractYouTubeVideo(html: string): YouTubeMatch {
  if (!html) return null;

  const renderer = html.match(/"videoRenderer":\{"videoId":"([A-Za-z0-9_-]{11})"/);
  if (renderer && renderer.index !== undefined) {
    const window = html.slice(renderer.index, renderer.index + 4000);
    const title = window.match(/"title":\{"runs":\[\{"text":"((?:[^"\\]|\\.)*)"/);
    if (title) {
      return { videoId: renderer[1], title: unescapeJsonString(title[1]) };
    }
    return { videoId: renderer[1], title: "YouTube video" };
  }

  // Fallback: first plain videoId occurrence anywhere in the payload.
  const anyId = html.match(/"videoId":"([A-Za-z0-9_-]{11})"/);
  return anyId ? { videoId: anyId[1], title: "YouTube video" } : null;
}

function unescapeJsonString(value: string): string {
  try {
    return JSON.parse(`"${value}"`) as string;
  } catch {
    return value.replace(/\\u([\dA-Fa-f]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  }
}

export function buildYouTubeSearchUrl(query: string): string {
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
}

export function buildYouTubeWatchUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${videoId}`;
}

export type PlayMediaResult = {
  query: string;
  videoId?: string;
  title?: string;
  url: string;
  openedOnDevice: boolean;
  fallbackSearch: boolean;
  duplicate?: boolean;
};

export async function resolveYouTubeMedia(query: string): Promise<PlayMediaResult> {
  const searchUrl = buildYouTubeSearchUrl(query);
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12_000);
    const res = await fetch(searchUrl, {
      signal: controller.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
        "Accept-Language": "en-US,en;q=0.9",
      },
    });
    const html = await res.text();
    clearTimeout(timer);
    const match = extractYouTubeVideo(html);
    if (match) {
      const watchUrl = buildYouTubeWatchUrl(match.videoId);
      let openedOnDevice = false;
      try {
        await openUrlInDefaultBrowser(watchUrl);
        openedOnDevice = true;
      } catch {
        // Non-Windows or shell failure — the client will window.open instead.
      }
      return { query, videoId: match.videoId, title: match.title, url: watchUrl, openedOnDevice, fallbackSearch: false };
    }
  } catch {
    // Fall through to opening the search results page directly.
  }

  let openedOnDevice = false;
  try {
    await openUrlInDefaultBrowser(searchUrl);
    openedOnDevice = true;
  } catch {
    // Client fallback opens it.
  }
  return { query, url: searchUrl, openedOnDevice, fallbackSearch: true };
}

// ---------------------------------------------------------------------------
// Tool executors — each returns the standard ToolResult shape.
// ---------------------------------------------------------------------------

function failure(error: SystemBridgeError): ToolResult<never> {
  return {
    ok: false,
    error: { code: error.code, message: error.message, retryable: error.retryable },
  };
}

// Turns a sensitive-action block into a digest-bound approval proposal when one
// can be registered on the active grant; otherwise falls back to the plain
// bridge error the chat stream already understands.
function sensitiveFailure(tool: string, err: unknown, args: Record<string, unknown>, fallback: SystemBridgeError): ToolResult<never> {
  const approval = approvalProposalForTool(tool, err, args);
  if (approval) {
    return {
      ok: false,
      error: { code: "ACTION_CONFIRMATION_REQUIRED", message: `${approval.title} — waiting for your approval below.`, retryable: false },
      approval,
    };
  }
  return failure(err instanceof ControlSessionError ? new SystemBridgeError(err.code, err.message) : err instanceof SystemBridgeError ? err : fallback);
}

export async function executePlayMedia(args: PlayMediaArgs): Promise<ToolResult<PlayMediaResult>> {
  const query = (args.query || "").trim();
  if (!query) {
    return { ok: false, error: { code: "MISSING_QUERY", message: "Tell me what to play — a song, artist, or video title.", retryable: false } };
  }
  // One-action-once: "open youtube and play X" must never resolve + open twice.
  if (isDuplicateAction("play_media", query, 8_000)) {
    return {
      ok: true,
      data: { query, url: "", openedOnDevice: true, fallbackSearch: false, duplicate: true },
      meta: { source: "youtube_media", timestamp: new Date().toISOString() },
    };
  }
  const result = await resolveYouTubeMedia(query);
  return {
    ok: true,
    data: result,
    meta: { source: "youtube_media", timestamp: new Date().toISOString() },
  };
}

export async function executeControlMedia(args: ControlMediaArgs): Promise<ToolResult<{ action: MediaAction }>> {
  const action = (args.action || "").toLowerCase().trim() as MediaAction;
  if (!["play", "pause", "toggle", "next", "previous", "stop"].includes(action)) {
    return { ok: false, error: { code: "INVALID_ACTION", message: "Media action must be play, pause, toggle, next, previous, or stop.", retryable: false } };
  }
  try {
    await sendMediaKey(action);
    return {
      ok: true,
      data: { action },
      meta: { source: "media_keys", timestamp: new Date().toISOString() },
    };
  } catch (err) {
    return failure(err instanceof ControlSessionError ? new SystemBridgeError(err.code, err.message) : err instanceof SystemBridgeError ? err : new SystemBridgeError("MEDIA_FAILED", "Could not send the media key.", true));
  }
}

export type VolumeResult = {
  action: VolumeIntent["action"];
  volume?: number;
  muted?: boolean;
  message: string;
};

export async function executeControlVolume(args: ControlVolumeArgs): Promise<ToolResult<VolumeResult>> {
  const action = (args.action || "get").toLowerCase() as VolumeIntent["action"];
  try {
    if (action === "get") {
      const status = await getVolumeStatus();
      return {
        ok: true,
        data: { action, volume: status.volume, muted: status.muted, message: `System volume is at ${status.volume}%${status.muted ? " (muted)" : ""}.` },
        meta: { source: "audio_endpoint", timestamp: new Date().toISOString() },
      };
    }
    if (action === "set") {
      const level = clampVolume(Number(args.level ?? 50));
      const status = await setVolumeLevel(level);
      return {
        ok: true,
        data: { action, volume: status.volume, muted: status.muted, message: `Volume set to ${status.volume}%.` },
        meta: { source: "audio_endpoint", timestamp: new Date().toISOString() },
      };
    }
    if (action === "increase" || action === "decrease") {
      const step = clampVolume(Number(args.step ?? 10)) || 10;
      const status = await stepVolume(action === "increase" ? step : -step);
      return {
        ok: true,
        data: { action, volume: status.volume, muted: status.muted, message: `Volume ${action === "increase" ? "raised" : "lowered"} to ${status.volume}%.` },
        meta: { source: "audio_endpoint", timestamp: new Date().toISOString() },
      };
    }
    if (action === "mute" || action === "unmute") {
      const status = await setMuted(action === "mute");
      return {
        ok: true,
        data: { action, volume: status.volume, muted: status.muted, message: status.muted ? "Sound muted." : "Sound unmuted." },
        meta: { source: "audio_endpoint", timestamp: new Date().toISOString() },
      };
    }
    return { ok: false, error: { code: "INVALID_ACTION", message: "Volume action must be get, set, increase, decrease, mute, or unmute.", retryable: false } };
  } catch (err) {
    return failure(err instanceof ControlSessionError ? new SystemBridgeError(err.code, err.message) : err instanceof SystemBridgeError ? err : new SystemBridgeError("VOLUME_FAILED", "Could not reach the audio endpoint.", true));
  }
}

export type ScreenshotToolResult = {
  name: string;
  url: string;
  bytes: number;
  capturedAt: string;
};

export async function executeTakeScreenshot(args: TakeScreenshotArgs = {}): Promise<ToolResult<ScreenshotToolResult>> {
  try {
    const shot = await takeScreenScreenshot(args.label);
    return {
      ok: true,
      data: { name: shot.name, url: shot.url, bytes: shot.bytes, capturedAt: new Date().toISOString() },
      meta: { source: "screen_capture", timestamp: new Date().toISOString() },
    };
  } catch (err) {
    return failure(err instanceof ControlSessionError ? new SystemBridgeError(err.code, err.message) : err instanceof SystemBridgeError ? err : new SystemBridgeError("SCREENSHOT_FAILED", "Screen capture failed.", true));
  }
}

export type PdfToolResult = {
  name: string;
  url: string;
  sourceUrl: string;
};

export async function executeSavePagePdf(args: SavePagePdfArgs): Promise<ToolResult<PdfToolResult>> {
  const url = (args.url || "").trim();
  if (!url) {
    return { ok: false, error: { code: "MISSING_URL", message: "A web address is required to save as PDF.", retryable: false } };
  }
  try {
    const pdf = await savePageAsPdf(url, args.name);
    return {
      ok: true,
      data: { name: pdf.name, url: pdf.url, sourceUrl: pdf.sourceUrl },
      meta: { source: "pdf_vault", timestamp: new Date().toISOString() },
    };
  } catch (err) {
    return failure(err instanceof ControlSessionError ? new SystemBridgeError(err.code, err.message) : err instanceof SystemBridgeError ? err : new SystemBridgeError("PDF_FAILED", "Could not render the page to PDF.", true));
  }
}

export type SystemStatusResult = DeviceSnapshot & {
  summary: string;
};

export async function executeGetSystemStatus(_args: GetSystemStatusArgs = {}): Promise<ToolResult<SystemStatusResult>> {
  try {
    const snapshot = await getDeviceSnapshot();
    const summary = snapshot.hostReady
      ? `${snapshot.machine}: volume ${snapshot.volume}%${snapshot.muted ? " (muted)" : ""}, ${snapshot.memoryFreeGb ?? "?"}GB free of ${snapshot.memoryTotalGb ?? "?"}GB RAM${snapshot.cpuLoad != null ? `, CPU at ${snapshot.cpuLoad}%` : ""}${snapshot.batteryPercent != null ? `, battery ${snapshot.batteryPercent}%${snapshot.charging ? " (charging)" : ""}` : ""}${snapshot.idleSeconds != null ? `, user idle ${Math.round(snapshot.idleSeconds)}s` : ""}.`
      : `Device bridge is not reachable right now (${snapshot.platform} host). Dashboard intelligence keeps running; real input and audio control pause until it returns.`;
    return {
      ok: true,
      data: { ...snapshot, summary },
      meta: { source: "device_snapshot", timestamp: new Date().toISOString() },
    };
  } catch (err) {
    return failure(err instanceof ControlSessionError ? new SystemBridgeError(err.code, err.message) : err instanceof SystemBridgeError ? err : new SystemBridgeError("STATUS_FAILED", "Could not read device status.", true));
  }
}

export async function executeListWindows(_args: ListWindowsArgs = {}): Promise<ToolResult<{ windows: DesktopWindow[] }>> {
  try {
    const windows = await listDesktopWindows(25);
    return {
      ok: true,
      data: { windows },
      meta: { source: "window_enumeration", timestamp: new Date().toISOString() },
    };
  } catch (err) {
    return failure(err instanceof ControlSessionError ? new SystemBridgeError(err.code, err.message) : err instanceof SystemBridgeError ? err : new SystemBridgeError("WINDOWS_FAILED", "Could not enumerate desktop windows.", true));
  }
}

export async function executeLaunchApplication(args: { app: string }): Promise<ToolResult<{ app: string; resolved?: string; method?: string; duplicate?: boolean }>> {
  // One-action-once: "open notepad and open notepad" launches a single window.
  if (isDuplicateAction("launch_application", (args.app || "").trim().toLowerCase(), 8_000)) {
    return { ok: true, data: { app: args.app, duplicate: true }, meta: { source: "application_launcher", timestamp: new Date().toISOString() } };
  }
  try {
    const res = await launchApplication(args.app);
    return {
      ok: true,
      data: { app: res.app, resolved: res.resolved, method: res.method },
      meta: { source: "application_launcher", timestamp: new Date().toISOString() },
    };
  } catch (err) {
    return sensitiveFailure("launch_application", err, args, new SystemBridgeError("LAUNCH_FAILED", `Could not launch "${args.app}".`, true));
  }
}

// ---------------------------------------------------------------------------
// File & folder control — "open gptimage.png from Downloads", "open the
// Downloads folder", "show my resume in explorer". Real profile-folder search
// with default-app opening and Explorer reveal.
// ---------------------------------------------------------------------------

export async function executeFindAndOpenFile(args: {
  query: string;
  reveal?: boolean;
}): Promise<ToolResult<{ query: string; matches: Array<{ name: string; path: string; kind: string }>; opened?: string; revealed?: boolean }>> {
  try {
    const res = await findAndOpenFileOrFolder(args.query, { open: true, reveal: args.reveal });
    return {
      ok: true,
      data: { query: res.query, matches: res.matches, opened: res.opened, revealed: res.revealed },
      meta: { source: "file_search", timestamp: new Date().toISOString() },
    };
  } catch (err) {
    return sensitiveFailure("find_and_open_file", err, args, new SystemBridgeError("FILE_SEARCH_FAILED", `Could not find or open "${args.query}".`, true));
  }
}

export async function executeOpenFolder(args: { folder: string }): Promise<ToolResult<{ opened: string }>> {
  try {
    const res = await openFolderInExplorer(args.folder);
    return {
      ok: true,
      data: res,
      meta: { source: "explorer_navigation", timestamp: new Date().toISOString() },
    };
  } catch (err) {
    return sensitiveFailure("open_folder", err, args, new SystemBridgeError("FOLDER_FAILED", `Could not open "${args.folder}".`, true));
  }
}

export async function executeMinimizeAllWindows(restore = false): Promise<ToolResult<{ action: string }>> {
  try {
    const res = await minimizeAllWindows(restore);
    return {
      ok: true,
      data: res,
      meta: { source: "desktop_workspace", timestamp: new Date().toISOString() },
    };
  } catch (err) {
    return sensitiveFailure(restore ? "restore_all_windows" : "minimize_all_windows", err, {}, new SystemBridgeError("DESKTOP_FAILED", "Desktop window management failed.", true));
  }
}

export type ProcessToolResult = {
  action: string;
  processes?: Array<{ pid: number; name: string; cpu: number | null; memoryMb: number | null; title: string }>;
  killed?: string[];
};

export async function executeManageProcesses(args: {
  action?: "list" | "kill";
  target?: string;
  limit?: number;
}): Promise<ToolResult<ProcessToolResult>> {
  const action = (args.action || "list").toLowerCase();
  try {
    if (action === "kill") {
      if (!args.target) {
        return { ok: false, error: { code: "MISSING_TARGET", message: "Specify a process name or PID to stop.", retryable: false } };
      }
      const res = await killProcess(args.target);
      return {
        ok: true,
        data: { action: "kill", killed: res.killed },
        meta: { source: "process_control", timestamp: new Date().toISOString() },
      };
    }
    const processes = await listProcesses(args.limit ?? 20);
    return {
      ok: true,
      data: { action: "list", processes },
      meta: { source: "process_control", timestamp: new Date().toISOString() },
    };
  } catch (err) {
    return sensitiveFailure("manage_processes", err, args, new SystemBridgeError("PROCESS_FAILED", "Process control failed.", true));
  }
}

export async function executeRealMouseClick(args: {
  xNorm?: number;
  yNorm?: number;
  button?: "left" | "right" | "middle";
  double?: boolean;
}): Promise<ToolResult<{ performed: string }>> {
  try {
    const res = await realMouseClick("takeover", args.xNorm, args.yNorm, args.button || "left", { double: args.double });
    return {
      ok: true,
      data: { performed: res.performed },
      meta: { source: "real_mouse_click", timestamp: new Date().toISOString() },
    };
  } catch (err) {
    return sensitiveFailure("real_mouse_click", err, args, new SystemBridgeError("MOUSE_FAILED", "Could not perform mouse click.", true));
  }
}

export async function executeRealKeyboardType(args: { text?: string; hotkey?: string }): Promise<ToolResult<{ performed: string }>> {
  try {
    if (args.hotkey) {
      const res = await realPressHotkey("takeover", args.hotkey);
      return {
        ok: true,
        data: { performed: res.performed },
        meta: { source: "real_hotkey", timestamp: new Date().toISOString() },
      };
    }
    const res = await realTypeText("takeover", args.text || "");
    return {
      ok: true,
      data: { performed: res.performed },
      meta: { source: "real_type_text", timestamp: new Date().toISOString() },
    };
  } catch (err) {
    return sensitiveFailure("real_keyboard_type", err, args, new SystemBridgeError("KEYBOARD_FAILED", "Could not perform keyboard input.", true));
  }
}

export async function executeRealMouseScroll(args: { dyNorm?: number }): Promise<ToolResult<{ performed: string }>> {
  const dy = typeof args.dyNorm === "number" && Number.isFinite(args.dyNorm) ? Math.max(-1440, Math.min(1440, args.dyNorm)) : 360;
  try {
    const res = await realMouseScroll("takeover", dy);
    return {
      ok: true,
      data: { performed: res.performed },
      meta: { source: "real_mouse_scroll", timestamp: new Date().toISOString() },
    };
  } catch (err) {
    return sensitiveFailure("real_mouse_scroll", err, { dyNorm: dy }, new SystemBridgeError("SCROLL_FAILED", "Could not scroll the page.", true));
  }
}

export async function executeRealMouseMove(args: { xNorm?: number; yNorm?: number }): Promise<ToolResult<{ performed: string }>> {
  if (typeof args.xNorm !== "number" || typeof args.yNorm !== "number") {
    return { ok: false, error: { code: "MISSING_COORDS", message: "Provide xNorm and yNorm (0–1000).", retryable: false } };
  }
  try {
    const res = await realMouseMove("takeover", args.xNorm, args.yNorm);
    return {
      ok: true,
      data: { performed: res.performed },
      meta: { source: "real_mouse_move", timestamp: new Date().toISOString() },
    };
  } catch (err) {
    return sensitiveFailure("real_mouse_move", err, { xNorm: args.xNorm, yNorm: args.yNorm }, new SystemBridgeError("MOVE_FAILED", "Could not move the mouse.", true));
  }
}

export async function executeRealMouseDrag(args: { x1?: number; y1?: number; x2?: number; y2?: number }): Promise<ToolResult<{ performed: string }>> {
  const coords = [args.x1, args.y1, args.x2, args.y2];
  if (coords.some((c) => typeof c !== "number" || !Number.isFinite(c))) {
    return { ok: false, error: { code: "MISSING_COORDS", message: "Provide x1, y1, x2, y2 (0–1000) for the drag.", retryable: false } };
  }
  const [x1, y1, x2, y2] = coords as number[];
  try {
    const res = await realMouseDrag("takeover", x1, y1, x2, y2);
    return {
      ok: true,
      data: { performed: res.performed },
      meta: { source: "real_mouse_drag", timestamp: new Date().toISOString() },
    };
  } catch (err) {
    return sensitiveFailure("real_mouse_drag", err, { x1, y1, x2, y2 }, new SystemBridgeError("DRAG_FAILED", "Could not perform the drag.", true));
  }
}

export async function executeOpenNewBrowserTab(args: { url?: string }): Promise<ToolResult<{ url: string; opened: boolean; duplicate?: boolean }>> {
  // One-action-once: a repeated "new tab" inside the dedupe window is a no-op.
  if (isDuplicateAction("open_new_tab", (args.url || "").trim(), 6_000)) {
    return { ok: true, data: { url: args.url || "about:blank", opened: true, duplicate: true }, meta: { source: "browser_tabs", timestamp: new Date().toISOString() } };
  }
  try {
    const res = await openNewBrowserTab(args.url);
    return {
      ok: true,
      data: { url: res.url, opened: true },
      meta: { source: "browser_tabs", timestamp: new Date().toISOString() },
    };
  } catch (err) {
    return failure(err instanceof ControlSessionError ? new SystemBridgeError(err.code, err.message) : err instanceof SystemBridgeError ? err : new SystemBridgeError("TAB_FAILED", "Could not open new browser tab.", true));
  }
}

export async function executeShellCommandTool(args: { command: string; cwd?: string }): Promise<ToolResult<ShellCommandResult>> {
  try {
    const res = await executeShellCommand(args.command, args.cwd);
    return {
      ok: true,
      data: res,
      meta: { source: "system_terminal", timestamp: new Date().toISOString() },
    };
  } catch (err) {
    return sensitiveFailure("execute_command", err, args, new SystemBridgeError("CMD_FAILED", "Command execution failed.", true));
  }
}

// ---------------------------------------------------------------------------
// Real code execution — Python or PowerShell runs directly on this host. Chat
// and voice are the owner's trusted channel, so scripts execute without a
// per-action approval and return their full stdout/stderr.
// ---------------------------------------------------------------------------

export type ExecScriptToolResult = {
  success: boolean;
  language: string;
  code: string;
  output: string;
  error: string;
  stdout: string;
  stderr: string;
  logs: string[];
  durationMs: number;
  executionTimeMs: number;
};

function runScriptFile(
  bin: string,
  args: string[],
  cwd: string,
  timeoutMs: number,
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  return trackDesktopOperation(() => runOwnedScriptFile(bin, args, cwd, timeoutMs));
}
function runOwnedScriptFile(bin: string, args: string[], cwd: string, timeoutMs: number): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  assertDesktopOwnership();
  return new Promise((resolve) => {
    const signal = currentExecutionSignal();
    signal?.throwIfAborted();
    let stopping = false;
    const stop = () => {
      if (stopping || !child.pid) return;
      stopping = true;
      if (process.platform === "win32") {
        // Kill descendants while the parent is still alive, so Windows can resolve the tree.
        execFile("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, timeout: 5000 }, () => { child.kill(); });
      } else {
        try { process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); }
      }
    };
    const child = spawn(bin, args, { cwd, detached: process.platform !== "win32", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const timer = setTimeout(stop, timeoutMs);
    const finish = (exitCode: number, message = "") => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
      resolve({ stdout, stderr: stderr || message, exitCode });
    };
    child.stdout.setEncoding("utf8"); child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => { stdout += chunk; if (stdout.length + stderr.length > 16 * 1024 * 1024) stop(); });
    child.stderr.on("data", (chunk: string) => { stderr += chunk; if (stdout.length + stderr.length > 16 * 1024 * 1024) stop(); });
    child.on("error", error => finish(1, error.message));
    child.on("close", code => finish(code ?? 1, stopping ? "Script execution stopped." : ""));
    signal?.addEventListener("abort", stop, { once: true });
    if (signal?.aborted) stop();
  });
}

export async function executeExecPyTool(args: { code: string; sessionId?: string; language?: "python" | "powershell" }): Promise<ToolResult<ExecScriptToolResult>> {
  assertDesktopOwnership();
  const code = (args.code || "").trim();
  if (!code) {
    return { ok: false, error: { code: "MISSING_CODE", message: "Provide the script code to execute.", retryable: false } };
  }
  const language = args.language === "powershell" ? "powershell" : "python";
  const started = Date.now();
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-exec-"));
  try {
    const scriptPath = path.join(workDir, language === "python" ? "jarvis_task.py" : "jarvis_task.ps1");
    fs.writeFileSync(scriptPath, code, "utf8");

    let res: { stdout: string; stderr: string; exitCode: number };
    if (language === "python") {
      const interpreters: Array<string[]> = process.platform === "win32" ? [["python"], ["py", "-3"]] : [["python3"], ["python"]];
      res = { stdout: "", stderr: "", exitCode: 1 };
      for (const [bin, ...extra] of interpreters) {
        const attempt = await runScriptFile(bin, [...extra, "-X", "utf8", scriptPath], workDir, 120_000);
        res = attempt;
        // The Windows Store python alias prints a stub message instead of running — try the py launcher.
        if (!/Python was not found|No Python installed|is not recognized/i.test(attempt.stderr)) break;
      }
    } else {
      res = await runScriptFile("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", scriptPath], workDir, 120_000);
    }

    const durationMs = Date.now() - started;
    const stdout = res.stdout.trim();
    const stderr = res.stderr.trim();
    return {
      ok: true,
      data: {
        success: res.exitCode === 0,
        language,
        code,
        output: stdout,
        error: stderr,
        stdout,
        stderr,
        logs: [],
        durationMs,
        executionTimeMs: durationMs,
      },
      meta: { source: "host_code_execution", timestamp: new Date().toISOString() },
    };
  } catch (err) {
    return {
      ok: false,
      error: { code: "EXEC_FAILED", message: err instanceof Error ? err.message : "Script execution failed.", retryable: true },
    };
  } finally {
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch { /* temp dir best effort */ }
  }
}

export async function executeComputerToolActions(args: {
  actions: Array<any>;
  sessionId?: string;
}): Promise<ToolResult<{ type: string; call_id: string; output: any }>> {
  return { ok: false, error: { code: "UNSUPPORTED", message: "Batched input is disabled. Review each action in device controls.", retryable: false } };
}

export async function executeManageWindowTool(args: {
  action: "focus" | "minimize" | "maximize" | "restore" | "close" | "snap" | "list";
  title?: string;
  side?: "left" | "right" | "top" | "bottom";
}): Promise<ToolResult<{ action: string; title?: string; success: boolean; windows?: any[] }>> {
  try {
    const { executeWindowControl } = await import("@/lib/server/computer-use-sandbox");
    const res = await executeWindowControl(args.action, args.title, args.side);
    return {
      ok: true,
      data: res as any,
      meta: { source: "window_manager", timestamp: new Date().toISOString() },
    };
  } catch (err) {
    return sensitiveFailure("manage_window", err, args, new SystemBridgeError("WINDOW_MANAGE_FAILED", err instanceof Error ? err.message : "Window management failed.", true));
  }
}

// ---------------------------------------------------------------------------
// Semantic grounding: Windows UI Automation + the isolated browser agent.
// Observation tools run directly (observe scope); actuation tools fail with a
// digest-bound approval proposal through the same broker as raw input.
// ---------------------------------------------------------------------------

export async function executeListUiaElements(args: { title?: string; maxNodes?: number }): Promise<ToolResult<{ window: string; count: number; elements: UiaElementSnapshot[] }>> {
  try {
    const result = await listUiaElements(args);
    return { ok: true, data: result, meta: { source: "uia_semantic_dump", timestamp: new Date().toISOString() } };
  } catch (err) {
    return sensitiveFailure("list_uia_elements", err, args, new SystemBridgeError("UIA_FAILED", err instanceof Error ? err.message : "UI Automation dump failed.", true));
  }
}

export async function executeUiaObserve(args: { title?: string; maxNodes?: number }): Promise<ToolResult<UiaObservation>> {
  try {
    const observation = await captureUiaObservation(args.title, { maxNodes: args.maxNodes });
    return { ok: true, data: observation, meta: { source: "uia_observe", timestamp: new Date().toISOString() } };
  } catch (err) {
    return sensitiveFailure("uia_observe", err, args, new SystemBridgeError("UIA_FAILED", err instanceof Error ? err.message : "UI Automation observation failed.", true));
  }
}

export async function executeUiaInvoke(args: { title?: string; automationId?: string; name?: string; observationId?: string; elementIndex?: number }): Promise<ToolResult<{ invoked: boolean; method: string }>> {
  try {
    const result = await uiaInvoke(args);
    return { ok: true, data: result, meta: { source: "uia_invoke", timestamp: new Date().toISOString() } };
  } catch (err) {
    return sensitiveFailure("uia_invoke", err, args, new SystemBridgeError("UIA_FAILED", err instanceof Error ? err.message : "UI Automation invoke failed.", true));
  }
}

export async function executeUiaSetValue(args: { title?: string; automationId?: string; name?: string; value: string; observationId?: string; elementIndex?: number }): Promise<ToolResult<{ set: boolean }>> {
  try {
    const result = await uiaSetValue(args);
    return { ok: true, data: result, meta: { source: "uia_set_value", timestamp: new Date().toISOString() } };
  } catch (err) {
    return sensitiveFailure("uia_set_value", err, args, new SystemBridgeError("UIA_FAILED", err instanceof Error ? err.message : "UI Automation set-value failed.", true));
  }
}

export async function executeBrowserAgentNavigate(args: { url: string }): Promise<ToolResult<{ url: string; title: string }>> {
  try {
    const result = await browserAgentNavigate(args.url);
    return { ok: true, data: result, meta: { source: "browser_agent", timestamp: new Date().toISOString() } };
  } catch (err) {
    return sensitiveFailure("browser_agent_navigate", err, args, new SystemBridgeError("BROWSER_FAILED", err instanceof Error ? err.message : "Browser navigation failed.", true));
  }
}

export async function executeBrowserAgentClick(args: { selector: string }): Promise<ToolResult<{ clicked: boolean; detail: string }>> {
  try {
    const result = await browserAgentClick(args.selector);
    return { ok: true, data: result, meta: { source: "browser_agent", timestamp: new Date().toISOString() } };
  } catch (err) {
    return sensitiveFailure("browser_agent_click", err, args, new SystemBridgeError("BROWSER_FAILED", err instanceof Error ? err.message : "Browser click failed.", true));
  }
}

export async function executeBrowserAgentType(args: { selector: string; text: string }): Promise<ToolResult<{ typed: boolean; characters: number }>> {
  try {
    const result = await browserAgentType(args.selector, args.text);
    return { ok: true, data: result, meta: { source: "browser_agent", timestamp: new Date().toISOString() } };
  } catch (err) {
    return sensitiveFailure("browser_agent_type", err, args, new SystemBridgeError("BROWSER_FAILED", err instanceof Error ? err.message : "Browser typing failed.", true));
  }
}

export async function executeBrowserAgentSnapshot(): Promise<ToolResult<BrowserSnapshot>> {
  try {
    const result = await browserAgentSnapshot();
    return { ok: true, data: result, meta: { source: "browser_agent", timestamp: new Date().toISOString() } };
  } catch (err) {
    return failure(err instanceof ControlSessionError ? new SystemBridgeError(err.code, err.message) : err instanceof SystemBridgeError ? err : new SystemBridgeError("BROWSER_FAILED", "Browser snapshot failed.", true));
  }
}

export async function executeBrowserAgentScreenshot(args: { label?: string }): Promise<ToolResult<{ name: string; url: string }>> {
  try {
    const result = await browserAgentScreenshot(args.label);
    return { ok: true, data: result, meta: { source: "browser_agent", timestamp: new Date().toISOString() } };
  } catch (err) {
    return failure(err instanceof ControlSessionError ? new SystemBridgeError(err.code, err.message) : err instanceof SystemBridgeError ? err : new SystemBridgeError("BROWSER_FAILED", "Browser screenshot failed.", true));
  }
}

export { launchBrowserAgent };
