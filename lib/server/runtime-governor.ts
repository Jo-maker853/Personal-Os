import "server-only";

import type { ActionStep, CapabilityScope, JobContext } from "@/src/runtime/core/types";
import { CapabilityBroker } from "@/src/runtime/governance/broker";
import { Critic } from "@/src/runtime/governance/critic";

/**
 * Governance gate for real device actuation.
 *
 * Wires the src/runtime governance primitives into the control path: every
 * action about to execute through the device action broker is first evaluated
 * by the runtime CapabilityBroker (least-privilege scope mapping + sandboxed
 * path checks) and the runtime Critic (destructive-command blacklist +
 * invariant validation). The gate is additive: it runs only once execution is
 * imminent, after the approval digest has been consumed upstream, and never
 * replaces the digest-confirmation flow itself.
 */

export type GovernanceRejectionCode =
  | "GOVERNANCE_CAPABILITY_DENIED"
  | "GOVERNANCE_CRITIC_VIOLATION";

export interface GovernedActionDecision {
  allowed: boolean;
  code?: GovernanceRejectionCode;
  reason: string;
  /** True when the governor could not run and the action was admitted fail-open. */
  governor_unavailable?: boolean;
}

export interface RuntimeGovernor {
  evaluate(tool: string, args: Record<string, unknown>): GovernedActionDecision;
}

// Capability grants bound to the approved device-action catalog. Only scopes
// the digest-approved device tools legitimately need are granted; every other
// scope-mapped tool name (including unknown ones) is denied least-privilege.
const DEVICE_TOOL_SCOPES: Readonly<Record<string, readonly CapabilityScope[]>> = {
  real_mouse_click: [],
  real_keyboard_type: [],
  real_mouse_scroll: [],
  real_mouse_move: [],
  real_mouse_drag: [],
  execute_command: ["shell:execute"],
  launch_application: [],
  manage_window: [],
  uia_invoke: [],
  uia_set_value: [],
  browser_agent_navigate: [],
  browser_agent_click: [],
  browser_agent_type: [],
  open_url: [],
};

/**
 * Canonical scan twin for the runtime critic. The critic's destructive
 * blacklist is written against POSIX-style command text and anchors its
 * trailing word boundary on a following path component, so Windows idioms
 * ("rm -rf C:\", "format d:") are invisible to a raw scan. The twin maps
 * Windows drive references onto POSIX form and gives bare trailing
 * separators a synthetic component. Raw arguments are never modified; the
 * twin is only an additional scan surface fed to the critic.
 */
function criticScanTwin(value: string): string {
  let twin = value.replace(/\\/g, "/");
  // Map the Windows recursive-delete idiom onto the POSIX form the runtime
  // blacklist recognizes (the raw form is unreadable once JSON-escaped).
  twin = twin.replace(/\b(?:rmdir|rd)\s+\/s\s+\/q\s+/gi, "rm -rf ");
  twin = twin.replace(/\b([a-zA-Z]):\//g, (_match, drive: string) => `/${drive.toLowerCase()}/`);
  if (/[\\/:]$/.test(twin)) twin += "root";
  return twin;
}

function collectScanTwins(value: unknown, depth: number, out: string[]): void {
  if (depth > 4 || value == null) return;
  if (typeof value === "string") {
    if (value.length > 0) out.push(criticScanTwin(value));
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectScanTwins(item, depth + 1, out);
    return;
  }
  if (typeof value === "object") {
    for (const item of Object.values(value as Record<string, unknown>)) collectScanTwins(item, depth + 1, out);
  }
}

function toActionStep(tool: string, inputParams: Record<string, unknown>): ActionStep {
  return {
    step_id: "governed_device_action",
    title: `Govern device action '${tool}'`,
    tool,
    reversibility: "IRREVERSIBLE",
    input_params: inputParams,
    status: "EXECUTING",
    retry_count: 0,
    max_retries: 0,
  };
}

function toJobContext(tool: string, grants: readonly CapabilityScope[]): JobContext {
  const now = Date.now();
  return {
    job_id: "device-control",
    goal: `Direct device actuation via '${tool}'`,
    owner: "operator",
    capability_grants: [...grants],
    plan: { subtasks: [], dependency_edges: [] },
    steps: [],
    evidence: [],
    budget: { max_cost_usd: 0, current_cost_usd: 0, max_wall_time_sec: 0, max_tool_calls: 0, tool_call_count: 0 },
    checkpoint: { sequence_num: 0, current_fsm_state: "RUNNING" },
    status: "RUNNING",
    created_at: now,
    updated_at: now,
  };
}

export function createRuntimeGovernor(): RuntimeGovernor {
  const broker = new CapabilityBroker();
  const critic = new Critic();

  return {
    evaluate(tool: string, args: Record<string, unknown>): GovernedActionDecision {
      const safeTool = typeof tool === "string" ? tool : "";
      const grants = DEVICE_TOOL_SCOPES[safeTool] ?? [];

      // Least-privilege scope mapping and sandboxed path checks on the raw args.
      const brokerResult = broker.evaluateStep(toActionStep(safeTool, args), [...grants]);
      if (!brokerResult.permitted) {
        return {
          allowed: false,
          code: "GOVERNANCE_CAPABILITY_DENIED",
          reason: brokerResult.reason ?? "Capability broker denied the action.",
        };
      }

      // Destructive-command blacklist and invariant checks. The canonical scan
      // twin surfaces Windows-style destructive idioms to the runtime
      // blacklist's POSIX-anchored patterns.
      const twins: string[] = [];
      collectScanTwins(args, 0, twins);
      const criticStep = toActionStep(safeTool, { ...args, __governor_posix_scan: twins });
      const criticResult = critic.evaluateStep(criticStep, toJobContext(safeTool, grants));
      if (!criticResult.approved) {
        return {
          allowed: false,
          code: "GOVERNANCE_CRITIC_VIOLATION",
          reason: criticResult.violations.join(" "),
        };
      }

      return { allowed: true, reason: "Approved by runtime governance (capability broker + invariant critic)." };
    },
  };
}

let cachedGovernor: RuntimeGovernor | null | undefined;
let loggedUnavailable = false;

function logGovernorUnavailable(error: unknown): void {
  if (loggedUnavailable) return;
  loggedUnavailable = true;
  console.error(
    "[runtime-governor] Governor unavailable; device actions are admitted without governance review until restart.",
    error instanceof Error ? error.message : error,
  );
}

/**
 * Pure evaluation against an explicitly supplied governor. A null governor or
 * an evaluation crash fails open with an explicit `governor_unavailable` flag
 * instead of crashing the control path; the failure is logged once.
 */
export function evaluateWithGovernor(
  governor: RuntimeGovernor | null,
  tool: string,
  args: Record<string, unknown>,
): GovernedActionDecision {
  if (!governor) {
    return {
      allowed: true,
      reason: "Runtime governor unavailable; action admitted without governance review.",
      governor_unavailable: true,
    };
  }
  try {
    return governor.evaluate(tool, args);
  } catch (error) {
    logGovernorUnavailable(error);
    return {
      allowed: true,
      reason: "Runtime governor evaluation failed; action admitted without governance review.",
      governor_unavailable: true,
    };
  }
}

/** Governance gate used by the device action broker before dispatching a tool. */
export function governControlAction(tool: string, args: Record<string, unknown>): GovernedActionDecision {
  if (cachedGovernor === undefined) {
    try {
      cachedGovernor = createRuntimeGovernor();
    } catch (error) {
      cachedGovernor = null;
      logGovernorUnavailable(error);
    }
  }
  return evaluateWithGovernor(cachedGovernor, tool, args);
}
