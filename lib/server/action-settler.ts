/**
 * Post-action settle verification for real device actuation.
 *
 * Adapted from the design of OpenAI Codex's @oai/sky ActionSettler (a
 * defer-based post-action quiet period observed in the shipped runtime), and
 * extended with observation-based stabilization: after an actuation we poll a
 * cheap desktop fingerprint until it is stable for one interval or the
 * deadline passes. Evidence only — this never throws and never gates an
 * already-approved action; it only enriches the broker response so callers
 * (and the operator's audit trail) know whether the UI actually absorbed the
 * action.
 */

import { listDesktopWindows } from "@/lib/server/system-bridge";

export type SettleOptions = {
  /** Sky-style minimum quiet period after the action, in ms. */
  deferMs?: number;
  /** Polling interval between fingerprints, in ms. */
  pollMs?: number;
  /** Hard deadline for the whole settle, in ms. */
  deadlineMs?: number;
  /** Observation function; injectable for tests. */
  observe?: () => Promise<string | null>;
};

export type SettleEvidence = {
  tool: string;
  settled: boolean;
  settledMs: number;
  deferredMs: number;
  deadlineMs: number;
  observations: number;
  foreground: string | null;
  error?: string;
};

/** Tools whose effect lands in the desktop UI and is worth settling on. */
const SETTLING_TOOLS: ReadonlySet<string> = new Set([
  "real_mouse_click",
  "real_keyboard_type",
  "real_mouse_scroll",
  "real_mouse_move",
  "real_mouse_drag",
  "execute_command",
  "launch_application",
  "manage_window",
  "uia_invoke",
  "uia_set_value",
  "browser_agent_navigate",
  "browser_agent_click",
  "browser_agent_type",
]);

export function shouldSettleAfter(tool: string): boolean {
  return SETTLING_TOOLS.has(tool);
}

const DEFAULTS = { deferMs: 150, pollMs: 400, deadlineMs: 2500 } as const;

async function defaultObserve(): Promise<string | null> {
  const windows = await listDesktopWindows(8);
  return JSON.stringify(windows.slice(0, 8));
}

/**
 * Runs the settle loop against an injected observer. Stable means two
 * consecutive identical fingerprints; a changed fingerprint re-arms the loop
 * until the deadline. Resolves within roughly deadlineMs + pollMs in the worst
 * case and never rejects.
 */
export async function runSettle(
  tool: string,
  observe: () => Promise<string | null>,
  options: SettleOptions = {},
): Promise<SettleEvidence> {
  const { deferMs, pollMs, deadlineMs } = { ...DEFAULTS, ...options };
  const startedAt = Date.now();
  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  try {
    await sleep(deferMs);
    let last = await observe();
    let observations = 1;
    let foreground: string | null = null;
    while (Date.now() - startedAt < deadlineMs) {
      await sleep(pollMs);
      const current = await observe();
      observations += 1;
      if (current !== null) {
        try {
          const parsed = JSON.parse(current) as Array<{ title?: string }>;
          foreground = parsed[0]?.title ?? null;
        } catch {
          foreground = null;
        }
      }
      if (current === last) {
        return {
          tool,
          settled: true,
          settledMs: Date.now() - startedAt,
          deferredMs: deferMs,
          deadlineMs,
          observations,
          foreground,
        };
      }
      last = current;
    }
    return {
      tool,
      settled: false,
      settledMs: deadlineMs,
      deferredMs: deferMs,
      deadlineMs,
      observations,
      foreground,
    };
  } catch (error) {
    return {
      tool,
      settled: false,
      settledMs: Date.now() - startedAt,
      deferredMs: deferMs,
      deadlineMs,
      observations: 0,
      foreground: null,
      error: error instanceof Error ? error.message : "settle observation failed",
    };
  }
}

/**
 * Broker entry point: settle after an actuation tool ran. No-op evidence for
 * observation-only tools so the response contract stays uniform.
 */
export async function settleAfterControlAction(
  tool: string,
  options: SettleOptions = {},
): Promise<SettleEvidence | null> {
  if (!shouldSettleAfter(tool)) return null;
  return runSettle(tool, options.observe ?? defaultObserve, options);
}
