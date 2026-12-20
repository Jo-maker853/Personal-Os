import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import "server-only";

import type { ToolResult } from "@/lib/jarvis-types";

// ---------------------------------------------------------------------------
// Android bridge — bounded control of one USB-connected (or wireless-paired)
// Android phone through adb. Ported from the standalone voice-assistant brain:
// exactly one authorized device is required, every argument is validated, and
// only the named actions below exist. No shell injection surface: args go to
// execFile as an argv array, never through a shell.
// ---------------------------------------------------------------------------

export const ANDROID_APPS: Record<string, string> = {
  chrome: "com.android.chrome",
  youtube: "com.google.android.youtube",
  settings: "com.android.settings",
  camera: "com.android.camera",
  whatsapp: "com.whatsapp",
  instagram: "com.instagram.android",
  gmail: "com.google.android.gm",
  maps: "com.google.android.apps.maps",
  spotify: "com.spotify.music",
  phone: "com.android.dialer",
  messages: "com.google.android.apps.messaging",
  playstore: "com.android.vending",
  calendar: "com.google.android.calendar",
  photos: "com.google.android.apps.photos",
};

class AndroidError extends Error {
  code: string;
  retryable: boolean;
  constructor(code: string, message: string, retryable = false) {
    super(message);
    this.code = code;
    this.retryable = retryable;
  }
}

function toolFailure<T>(err: AndroidError): ToolResult<T> {
  return { ok: false, error: { code: err.code, message: err.message, retryable: err.retryable } };
}

function runAdb(args: string[], timeoutMs = 15_000): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      "adb",
      args,
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          const message = String((err as { message?: string }).message || stderr || "adb failed");
          reject(new AndroidError("ADB_FAILED", message.slice(0, 300), true));
          return;
        }
        resolve({ stdout: String(stdout || ""), stderr: String(stderr || "") });
      },
    );
  });
}

async function authorizedSerial(): Promise<string> {
  let devices: { stdout: string };
  try {
    devices = await runAdb(["devices"], 8_000);
  } catch (err) {
    const message = err instanceof AndroidError && /ENOENT|not recognized/i.test(err.message)
      ? "Android Debug Bridge (adb) is not installed or not on PATH. Install Android platform-tools to control your phone."
      : (err as Error).message;
    throw new AndroidError("ADB_MISSING", message, true);
  }
  const serials = devices.stdout
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.trim())
    .filter((line) => line.endsWith("\tdevice"))
    .map((line) => line.split("\t")[0]);
  if (serials.length !== 1) {
    throw new AndroidError(
      "ADB_DEVICE_COUNT",
      `Connect and authorize exactly one Android device via USB debugging (ready: ${serials.length}).`,
      true,
    );
  }
  return serials[0];
}

async function withSerial(args: string[], timeoutMs?: number): Promise<{ stdout: string; stderr: string }> {
  const serial = await authorizedSerial();
  return runAdb(["-s", serial, ...args], timeoutMs);
}

function clampCoord(value: unknown): number {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n) || n < 0 || n > 9999) {
    throw new AndroidError("INVALID_ARGS", "Coordinates must be integers between 0 and 9999.");
  }
  return n;
}

function assertHttpUrl(value: unknown): string {
  const url = String(value || "").trim();
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new AndroidError("INVALID_URL", "Provide a complete http(s) URL for the phone to open.");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new AndroidError("INVALID_URL", "Only http and https URLs can be opened on the phone.");
  }
  if (url.length > 2048) {
    throw new AndroidError("INVALID_URL", "The URL is too long.");
  }
  return url;
}

function assertAdbText(value: unknown): string {
  const text = String(value || "").trim();
  if (!text) throw new AndroidError("INVALID_ARGS", "Provide the text to type.");
  if (text.length > 200) throw new AndroidError("INVALID_ARGS", "Keep typed text under 200 characters.");
  // adb `input text` treats spaces specially and rejects shell metacharacters.
  if (/[^a-zA-Z0-9 .,!?'@#%&()_+=\-]/.test(text.replace(/\s/g, ""))) {
    throw new AndroidError("INVALID_ARGS", "Text contains characters the phone keyboard bridge cannot type.");
  }
  return text.replace(/\s+/g, "%s");
}

// --- Tool executors -----------------------------------------------------------

export type AndroidStatusResult = { connected: true; model: string; androidVersion: string; battery?: string };

export async function executeAndroidStatus(): Promise<ToolResult<AndroidStatusResult>> {
  try {
    await withSerial(["get-state"], 8_000);
    const model = await withSerial(["shell", "getprop", "ro.product.model"]).catch(() => ({ stdout: "Android device" }));
    const version = await withSerial(["shell", "getprop", "ro.build.version.release"]).catch(() => ({ stdout: "?" }));
    return {
      ok: true,
      data: {
        connected: true,
        model: model.stdout.trim() || "Android device",
        androidVersion: version.stdout.trim() || "?",
      },
      meta: { source: "android_bridge", timestamp: new Date().toISOString() },
    };
  } catch (err) {
    return toolFailure(err instanceof AndroidError ? err : new AndroidError("ADB_FAILED", String(err), true));
  }
}

export async function executeAndroidHome(): Promise<ToolResult<{ action: string }>> {
  try {
    await withSerial(["shell", "input", "keyevent", "3"]);
    return { ok: true, data: { action: "home" }, meta: { source: "android_bridge", timestamp: new Date().toISOString() } };
  } catch (err) {
    return toolFailure(err instanceof AndroidError ? err : new AndroidError("ADB_FAILED", String(err), true));
  }
}

export async function executeAndroidBack(): Promise<ToolResult<{ action: string }>> {
  try {
    await withSerial(["shell", "input", "keyevent", "4"]);
    return { ok: true, data: { action: "back" }, meta: { source: "android_bridge", timestamp: new Date().toISOString() } };
  } catch (err) {
    return toolFailure(err instanceof AndroidError ? err : new AndroidError("ADB_FAILED", String(err), true));
  }
}

export async function executeAndroidScreenshot(): Promise<ToolResult<{ name: string; imageBase64: string; bytes: number }>> {
  try {
    const shot = await withSerial(["exec-out", "screencap", "-p"], 20_000);
    const buffer = Buffer.from(shot.stdout, "binary");
    if (buffer.length < 8 || buffer[0] !== 0x89 || buffer[1] !== 0x50) {
      throw new AndroidError("SCREENSHOT_FAILED", "The phone did not return a valid screenshot.", true);
    }
    if (buffer.length > 6 * 1024 * 1024) {
      throw new AndroidError("SCREENSHOT_TOO_LARGE", "The screenshot exceeds the transfer size limit.", true);
    }
    const name = `android_${Date.now()}.png`;
    const dir = path.join(os.tmpdir(), "jarvis-android");
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, name), buffer);
    } catch {
      // Vault write is best-effort; the base64 still reaches the UI.
    }
    return {
      ok: true,
      data: { name, imageBase64: buffer.toString("base64"), bytes: buffer.length },
      meta: { source: "android_bridge", timestamp: new Date().toISOString() },
    };
  } catch (err) {
    return toolFailure(err instanceof AndroidError ? err : new AndroidError("SCREENSHOT_FAILED", String(err), true));
  }
}

export async function executeAndroidOpenApp(args: { app: string }): Promise<ToolResult<{ app: string; package: string }>> {
  try {
    const key = String(args.app || "").trim().toLowerCase();
    const pkg = ANDROID_APPS[key];
    if (!pkg) {
      const known = Object.keys(ANDROID_APPS).join(", ");
      return {
        ok: false,
        error: { code: "UNKNOWN_APP", message: `I can launch these Android apps: ${known}.`, retryable: false },
      };
    }
    await withSerial(["shell", "monkey", "-p", pkg, "-c", "android.intent.category.LAUNCHER", "1"]);
    return {
      ok: true,
      data: { app: key, package: pkg },
      meta: { source: "android_bridge", timestamp: new Date().toISOString() },
    };
  } catch (err) {
    return toolFailure(err instanceof AndroidError ? err : new AndroidError("APP_FAILED", String(err), true));
  }
}

export async function executeAndroidOpenUrl(args: { url: string }): Promise<ToolResult<{ url: string }>> {
  try {
    const url = assertHttpUrl(args.url);
    await withSerial(["shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", url]);
    return { ok: true, data: { url }, meta: { source: "android_bridge", timestamp: new Date().toISOString() } };
  } catch (err) {
    return toolFailure(err instanceof AndroidError ? err : new AndroidError("URL_FAILED", String(err), true));
  }
}

export async function executeAndroidTap(args: { x: number; y: number }): Promise<ToolResult<{ x: number; y: number }>> {
  try {
    const x = clampCoord(args.x);
    const y = clampCoord(args.y);
    await withSerial(["shell", "input", "tap", String(x), String(y)]);
    return { ok: true, data: { x, y }, meta: { source: "android_bridge", timestamp: new Date().toISOString() } };
  } catch (err) {
    return toolFailure(err instanceof AndroidError ? err : new AndroidError("TAP_FAILED", String(err), true));
  }
}

export async function executeAndroidSwipe(args: {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  durationMs?: number;
}): Promise<ToolResult<{ swiped: true }>> {
  try {
    const coords = [args.x1, args.y1, args.x2, args.y2].map(clampCoord);
    const duration = Math.min(3000, Math.max(100, Math.round(Number(args.durationMs || 350))));
    await withSerial(["shell", "input", "swipe", ...coords.map(String), String(duration)]);
    return { ok: true, data: { swiped: true }, meta: { source: "android_bridge", timestamp: new Date().toISOString() } };
  } catch (err) {
    return toolFailure(err instanceof AndroidError ? err : new AndroidError("SWIPE_FAILED", String(err), true));
  }
}

export async function executeAndroidType(args: { text: string }): Promise<ToolResult<{ typed: number }>> {
  try {
    const text = assertAdbText(args.text);
    await withSerial(["shell", "input", "text", text]);
    return {
      ok: true,
      data: { typed: String(args.text || "").length },
      meta: { source: "android_bridge", timestamp: new Date().toISOString() },
    };
  } catch (err) {
    return toolFailure(err instanceof AndroidError ? err : new AndroidError("TYPE_FAILED", String(err), true));
  }
}
