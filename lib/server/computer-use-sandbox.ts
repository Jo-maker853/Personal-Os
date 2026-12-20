import "server-only";

import { exec } from "node:child_process";
import { promisify } from "node:util";
import { existsSync, mkdirSync, writeFileSync, rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  realMouseClick,
  realMouseMove,
  realMouseDrag,
  realMouseDown,
  realMouseUp,
  realMouseScroll,
  realTypeText,
  realPressHotkey,
  takeScreenScreenshotBase64,
  manageWindow,
  isBlockedCommand,
  isWindows,
} from "@/lib/server/system-bridge";

export { isBlockedCommand };
import type {
  CuaAction,
  ComputerCallOutput,
  ComputerScreenshotObservation,
  CodeExecutionRequest,
  CodeExecutionResult,
  AgentInputMode,
} from "@/lib/computer-use-types";

const execAsync = promisify(exec);

// ---------------------------------------------------------------------------
// Multi-turn session persistence
// ---------------------------------------------------------------------------

export type SandboxSession = {
  id: string;
  createdAt: number;
  lastActiveAt: number;
  turnCount: number;
  variables: Map<string, string>;
  history: Array<{ action: string; durationMs: number; timestamp: number }>;
  lastScreenshotBase64?: string;
  activeWindow?: string;
};

const sessionStore = new Map<string, SandboxSession>();
const MAX_TURNS_PER_SESSION = 20;
const SESSION_TTL_MS = 60 * 60 * 1000; // 1 hour

export function getOrCreateSession(sessionId?: string): SandboxSession {
  const now = Date.now();
  // Cleanup stale sessions
  for (const [id, session] of sessionStore.entries()) {
    if (now - session.lastActiveAt > SESSION_TTL_MS) {
      sessionStore.delete(id);
    }
  }

  const id = sessionId && sessionId.trim() ? sessionId.trim() : `sess_${now}_${Math.random().toString(36).slice(2, 8)}`;
  let session = sessionStore.get(id);
  if (!session) {
    session = {
      id,
      createdAt: now,
      lastActiveAt: now,
      turnCount: 0,
      variables: new Map(),
      history: [],
    };
    sessionStore.set(id, session);
  } else {
    session.lastActiveAt = now;
  }
  return session;
}

export function resetSession(sessionId: string): void {
  sessionStore.delete(sessionId);
}

// ---------------------------------------------------------------------------
// 1. Code Execution Engine (OpenAI CUA `exec_py` Specification)
// ---------------------------------------------------------------------------

let pythonDetected: boolean | null = null;
let pythonCommand = "python";

async function detectPython(): Promise<boolean> {
  if (pythonDetected !== null) return pythonDetected;
  for (const cmd of ["python", "py", "python3"]) {
    try {
      const { stdout } = await execAsync(`${cmd} --version`, { timeout: 3000 });
      if (stdout.toLowerCase().includes("python")) {
        pythonDetected = true;
        pythonCommand = cmd;
        return true;
      }
    } catch {}
  }
  pythonDetected = false;
  return false;
}

export async function executeInSandbox(
  req: CodeExecutionRequest,
  _inputMode: AgentInputMode = "takeover",
): Promise<CodeExecutionResult> {
  const start = Date.now();
  const session = getOrCreateSession(req.sessionId);
  session.turnCount += 1;

  if (session.turnCount > MAX_TURNS_PER_SESSION) {
    throw new Error(`The computer use task reached the ${MAX_TURNS_PER_SESSION}-turn limit. Inspect the last result.`);
  }

  const code = (req.code || "").trim();
  if (!code) {
    throw new Error("Code execution request is empty.");
  }

  // Safety filter check
  const blocked = isBlockedCommand(code);
  if (blocked) {
    throw new Error(`Execution blocked by security guardrails: forbidden pattern '${blocked}'.`);
  }

  const hasPython = await detectPython();
  const language = req.language || (hasPython ? "python" : "powershell");

  const logs: string[] = [];
  let stdout = "";
  let stderr = "";
  let screenshotBase64: string | undefined;

  const tempDir = mkdtempSync(path.join(tmpdir(), "cua-exec-"));

  try {
    if (language === "python" && hasPython) {
      // Build persistent variable injection
      const varDeclarations = Array.from(session.variables.entries())
        .map(([k, v]) => `${k} = ${JSON.stringify(v)}`)
        .join("\n");

      // Python script wrapper with CUA helpers: display(), log(), pyautogui safe-wrapper
      const wrapperScript = `
import sys, os, time, json
try:
    import pyautogui
    pyautogui.FAILSAFE = True
except Exception:
    pass

_logs = []
def log(*args):
    _logs.append(" ".join(str(a) for a in args))

def display(img):
    try:
        import base64, io
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        print("__CUA_IMG__:" + base64.b64encode(buf.getvalue()).decode('utf-8'))
    except Exception as e:
        print("__CUA_LOG__: Failed to encode display image: " + str(e))

# Persistent variables from previous turns
${varDeclarations}

# User Script
${code}

# Flush logs
for _l in _logs:
    print("__CUA_LOG__:" + _l)
`;
      const scriptFile = path.join(tempDir, "script.py");
      writeFileSync(scriptFile, wrapperScript, "utf8");

      try {
        const res = await execAsync(`"${pythonCommand}" "${scriptFile}"`, {
          timeout: req.timeoutMs || 30_000,
          windowsHide: true,
          maxBuffer: 16 * 1024 * 1024,
        });
        stdout = res.stdout;
        stderr = res.stderr;
      } catch (err: any) {
        stdout = err.stdout || "";
        stderr = err.stderr || err.message || "Execution failed";
      }
    } else {
      // Native PowerShell / Windows automation fallback
      const scriptFile = path.join(tempDir, "script.ps1");
      writeFileSync(scriptFile, code, "utf8");
      try {
        const res = await execAsync(
          `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${scriptFile}"`,
          {
            timeout: req.timeoutMs || 30_000,
            windowsHide: true,
            maxBuffer: 16 * 1024 * 1024,
          },
        );
        stdout = res.stdout;
        stderr = res.stderr;
      } catch (err: any) {
        stdout = err.stdout || "";
        stderr = err.stderr || err.message || "PowerShell script failed";
      }
    }

    // Process output for __CUA_IMG__ and __CUA_LOG__
    const cleanLines: string[] = [];
    for (const line of stdout.split(/\r?\n/)) {
      if (line.startsWith("__CUA_IMG__:")) {
        screenshotBase64 = line.slice(12).trim();
      } else if (line.startsWith("__CUA_LOG__:")) {
        logs.push(line.slice(12).trim());
      } else if (line.trim()) {
        cleanLines.push(line);
      }
    }
    stdout = cleanLines.join("\n");

    // If no display(image) was called in the script, capture live screen now
    if (!screenshotBase64 && isWindows()) {
      try {
        const shot = await takeScreenScreenshotBase64();
        screenshotBase64 = shot.base64;
      } catch {
        // Best-effort screen capture
      }
    }

    if (screenshotBase64) {
      session.lastScreenshotBase64 = screenshotBase64;
    }

    const durationMs = Date.now() - start;
    session.history.push({
      action: `code_exec_${language}`,
      durationMs,
      timestamp: Date.now(),
    });

    return {
      success: !stderr || stderr.trim().length === 0 || stdout.length > 0,
      sessionId: session.id,
      stdout: stdout.trim(),
      stderr: stderr.trim(),
      logs,
      screenshotBase64,
      screenshotUrl: screenshotBase64 ? `data:image/png;base64,${screenshotBase64}` : undefined,
      durationMs,
      variables: Object.fromEntries(session.variables),
    };
  } finally {
    try {
      rmSync(tempDir, { recursive: true, force: true });
    } catch {}
  }
}

// ---------------------------------------------------------------------------
// 2. Structured Computer Tool Protocol (OpenAI CUA `computer` Tool)
// ---------------------------------------------------------------------------

export async function executeComputerCall(
  call: { call_id: string; actions: CuaAction[] },
  inputMode: AgentInputMode = "takeover",
  sessionId?: string,
): Promise<ComputerCallOutput> {
  const session = getOrCreateSession(sessionId);
  session.turnCount += 1;

  if (session.turnCount > MAX_TURNS_PER_SESSION) {
    throw new Error(`The computer use task reached the ${MAX_TURNS_PER_SESSION}-turn limit.`);
  }

  let actionsExecuted = 0;
  const logs: string[] = [];

  for (const act of call.actions) {
    switch (act.type) {
      case "click": {
        const button = act.button || "left";
        await realMouseClick(inputMode, act.x, act.y, button, { double: false });
        actionsExecuted += 1;
        logs.push(`Clicked ${button} at (${act.x ?? "cursor"}, ${act.y ?? "cursor"})`);
        break;
      }

      case "double_click": {
        const button = act.button || "left";
        await realMouseClick(inputMode, act.x, act.y, button, { double: true });
        actionsExecuted += 1;
        logs.push(`Double-clicked ${button} at (${act.x ?? "cursor"}, ${act.y ?? "cursor"})`);
        break;
      }

      case "triple_click": {
        const button = act.button || "left";
        await realMouseClick(inputMode, act.x, act.y, button, { double: true });
        await new Promise((r) => setTimeout(r, 60));
        await realMouseClick(inputMode, act.x, act.y, button, { double: false });
        actionsExecuted += 1;
        logs.push(`Triple-clicked at (${act.x ?? "cursor"}, ${act.y ?? "cursor"})`);
        break;
      }

      case "right_click": {
        await realMouseClick(inputMode, act.x, act.y, "right", { double: false });
        actionsExecuted += 1;
        logs.push(`Right-clicked at (${act.x ?? "cursor"}, ${act.y ?? "cursor"})`);
        break;
      }

      case "middle_click": {
        await realMouseClick(inputMode, act.x, act.y, "middle", { double: false });
        actionsExecuted += 1;
        logs.push(`Middle-clicked at (${act.x ?? "cursor"}, ${act.y ?? "cursor"})`);
        break;
      }

      case "move": {
        if (act.x !== undefined && act.y !== undefined) {
          await realMouseMove(inputMode, act.x, act.y);
          actionsExecuted += 1;
          logs.push(`Moved cursor to (${act.x}, ${act.y})`);
        }
        break;
      }

      case "mouse_down": {
        await realMouseDown(inputMode, act.button || "left");
        actionsExecuted += 1;
        logs.push(`Mouse down (${act.button || "left"})`);
        break;
      }

      case "mouse_up": {
        await realMouseUp(inputMode, act.button || "left");
        actionsExecuted += 1;
        logs.push(`Mouse up (${act.button || "left"})`);
        break;
      }

      case "drag": {
        const sx = act.startX ?? act.x ?? 0;
        const sy = act.startY ?? act.y ?? 0;
        const ex = act.endX ?? act.x ?? 0;
        const ey = act.endY ?? act.y ?? 0;
        await realMouseDrag(inputMode, sx, sy, ex, ey);
        actionsExecuted += 1;
        logs.push(`Dragged from (${sx}, ${sy}) to (${ex}, ${ey})`);
        break;
      }

      case "scroll": {
        const dy = act.dy ?? 240;
        await realMouseScroll(inputMode, dy);
        actionsExecuted += 1;
        logs.push(`Scrolled wheel by ${dy}`);
        break;
      }

      case "type": {
        if (act.text) {
          await realTypeText(inputMode, act.text);
          actionsExecuted += 1;
          logs.push(`Typed: "${act.text.slice(0, 30)}${act.text.length > 30 ? "…" : ""}"`);
        }
        break;
      }

      case "keypress": {
        const combo = act.combo || act.keys || "Enter";
        await realPressHotkey(inputMode, combo);
        actionsExecuted += 1;
        logs.push(`Pressed hotkey: ${combo}`);
        break;
      }

      case "wait": {
        const delay = Math.min(act.delayMs || 500, 5000);
        await new Promise((r) => setTimeout(r, delay));
        actionsExecuted += 1;
        logs.push(`Waited ${delay}ms`);
        break;
      }

      case "screenshot": {
        // Captured below
        break;
      }
    }
  }

  // Capture updated screenshot
  let observation: ComputerScreenshotObservation = {
    type: "computer_screenshot",
    image_url: "",
    detail: "original",
  };

  if (isWindows()) {
    try {
      const shot = await takeScreenScreenshotBase64();
      observation = {
        type: "computer_screenshot",
        image_url: `data:image/png;base64,${shot.base64}`,
        detail: "original",
        width: shot.width,
        height: shot.height,
      };
      session.lastScreenshotBase64 = shot.base64;
    } catch {}
  }

  return {
    type: "computer_call_output",
    call_id: call.call_id,
    output: observation,
  };
}

// ---------------------------------------------------------------------------
// 3. Window & Desktop Workspace Controller
// ---------------------------------------------------------------------------

export async function executeWindowControl(
  action: "focus" | "minimize" | "maximize" | "restore" | "close" | "snap" | "list",
  title?: string,
  side: "left" | "right" | "top" | "bottom" = "left",
) {
  if (action === "list") {
    const { listDesktopWindows } = await import("@/lib/server/system-bridge");
    const windows = await listDesktopWindows(30);
    return { success: true, windows };
  }
  return await manageWindow(action, title || "", side);
}
