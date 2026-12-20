/**
 * Model Context Protocol (MCP) bridge for the Agentic OS control plane.
 *
 * Exposes the OS as JSON-RPC 2.0 tools so external MCP clients (IDEs, agent
 * runtimes, CLIs) can drive the system with the same bounded authority as the
 * dashboard surfaces:
 * - Device dispatch runs inside the same control-grant context the chat
 *   surface uses; emergency lockdown still blocks everything.
 * - Sensitive actuation (mouse/keyboard/shell/UIA invoke) is never auto-approved
 *   over MCP: it stays behind the digest-approval flow in the dashboard, and
 *   only observation + routine tools are dispatchable here.
 * - Deep Work missions created over MCP are desktop-free by policy: desktop
 *   delegation requires a live browser control session.
 */

import { dispatchJarvisTool } from "@/lib/server/jarvis-agent";
import { getDeviceSnapshot } from "@/lib/server/system-bridge";
import {
  cancelDeepWorkMission,
  createDeepWorkMissionPlan,
  listDeepWorkMissionSummaries,
} from "@/lib/server/deep-work-engine";
import { getExpenseAnalytics } from "@/lib/server/expense-database";
import {
  getGovernanceTimeline,
  governanceMirrorAvailable,
  listGovernedJobs,
} from "@/lib/server/governance-mirror";
import {
  ControlSessionError,
  createControlGrant,
  runWithControlContext,
  type ControlGrant,
} from "@/lib/security/control-session";
import {
  getLockdownMetadata,
  getRecentAuditLogs,
  isSystemLockedDown,
  resetGlobalLockdown,
  triggerGlobalLockdown,
  verifyAuditLogIntegrity,
} from "@/lib/security/panic";
import { getActiveSessionCount } from "@/lib/security/session";
import { analyzeArtifactPath } from "@/lib/server/reverse-engineering-engine";
import { compareReverseTasks } from "@/lib/server/reverse-engineering-compare";
import { createReverseTask, getReverseTask } from "@/lib/server/reverse-engineering-store";
import { getDatabase } from "@/lib/server/database";

export const MCP_PROTOCOL_VERSION = "2024-11-05";
export const MCP_SERVER_INFO = { name: "agentic-os", version: "1.1.0" } as const;

/**
 * Observation + routine device tools only, mirroring the routine/observation
 * classification in lib/security/control-session.ts. Sensitive actuation
 * (real input, shell, UIA invoke, browser-agent typing) is deliberately
 * absent: it must be confirmed by a human through the digest-approval broker.
 */
export const MCP_DISPATCHABLE_TOOLS: ReadonlySet<string> = new Set([
  // observation
  "get_system_status",
  "take_screenshot",
  "list_windows",
  "get_idle",
  "system_audit",
  "list_uia_elements",
  "list_artifacts",
  // routine
  "set_volume",
  "volume_step",
  "set_mute",
  "media_key",
  "play_media",
  "open_url",
  "new_tab",
  "open_tab",
  "search_web",
  "launch_app",
  "focus_window",
  "save_pdf",
  "touchpad_move",
  "move_mouse",
  "scroll",
]);

type McpToolDefinition = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  handler: (args: Record<string, unknown>, actor: string) => Promise<unknown>;
};

const jsonSchema = (
  properties: Record<string, unknown>,
  required: string[] = [],
): Record<string, unknown> => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});

const MCP_TOOLS: McpToolDefinition[] = [
  {
    name: "system_status",
    description:
      "Live host telemetry snapshot from the device bridge: CPU, memory, battery, idle time, foreground window, and volume state.",
    inputSchema: jsonSchema({}),
    handler: async () => {
      try {
        return await getDeviceSnapshot();
      } catch (error) {
        return {
          available: false,
          error: error instanceof Error ? error.message : "Device snapshot failed.",
        };
      }
    },
  },
  {
    name: "list_deep_work",
    description: "List recent Deep Work missions with their status, stages, and budget usage.",
    inputSchema: jsonSchema({}),
    handler: async () => ({ missions: listDeepWorkMissionSummaries(20) }),
  },
  {
    name: "create_deep_work",
    description:
      "Decompose one objective into a checkpointed multi-agent Deep Work mission (planner, specialist stages, critic verification). Desktop control is never delegated over MCP.",
    inputSchema: jsonSchema(
      {
        objective: { type: "string", minLength: 1, maxLength: 4000 },
        focus: { type: "string", description: "Optional planning hint, e.g. research|engineering|operations." },
        budgetMinutes: { type: "number", description: "Optional wall-clock budget in minutes." },
      },
      ["objective"],
    ),
    handler: async (args) => {
      const objective = String(args.objective ?? "").trim();
      if (!objective) throw new Error("objective is required.");
      return createDeepWorkMissionPlan({
        objective,
        source: "tool",
        focus: typeof args.focus === "string" && args.focus ? args.focus : "auto",
        budgetMinutes: typeof args.budgetMinutes === "number" ? args.budgetMinutes : undefined,
        desktopControl: false,
      });
    },
  },
  {
    name: "cancel_deep_work",
    description: "Cancel a running or queued Deep Work mission by id.",
    inputSchema: jsonSchema({ id: { type: "string" } }, ["id"]),
    handler: async (args) => {
      const id = String(args.id ?? "").trim();
      if (!id) throw new Error("id is required.");
      const mission = cancelDeepWorkMission(id);
      if (!mission) throw new Error(`No Deep Work mission found for id: ${id}`);
      return mission;
    },
  },
  {
    name: "jarvis_dispatch",
    description:
      "Dispatch one whitelisted observation/routine Jarvis device tool (system status, screenshot, volume, media, open URL, launch app, window focus). Sensitive actuation is refused with TOOL_NOT_EXPOSED.",
    inputSchema: jsonSchema(
      {
        tool: { type: "string", description: "Tool name, e.g. get_system_status or open_url." },
        arguments: { type: "object", description: "Tool arguments object." },
      },
      ["tool"],
    ),
    handler: async (args) => {
      const tool = String(args.tool ?? "").toLowerCase().trim();
      if (!tool) throw new Error("tool is required.");
      if (!MCP_DISPATCHABLE_TOOLS.has(tool)) {
        return {
          allowed: false,
          code: "TOOL_NOT_EXPOSED",
          hint: `Tool '${tool}' is not exposed over MCP. Sensitive device actuation must be confirmed by a human through the dashboard's digest-approval flow.`,
        };
      }
      if (isSystemLockedDown()) {
        return {
          allowed: false,
          code: "LOCKDOWN_ACTIVE",
          hint: "Emergency stop is engaged. Recover on the host console first.",
        };
      }
      let grant: ControlGrant;
      try {
        grant = createControlGrant("host", "control");
      } catch (error) {
        return {
          allowed: false,
          code: error instanceof ControlSessionError ? error.code : "GRANT_REFUSED",
          hint: error instanceof Error ? error.message : "Device grant refused.",
        };
      }
      const toolArguments =
        args.arguments && typeof args.arguments === "object" && !Array.isArray(args.arguments)
          ? (args.arguments as Record<string, unknown>)
          : {};
      return runWithControlContext(
        { grantId: grant.id, sensitiveApproved: false },
        () => dispatchJarvisTool(tool, toolArguments),
      );
    },
  },
  {
    name: "expenses_summary",
    description: "Local-first expense ledger analytics: today's spend, 7-day breakdown, and category distribution.",
    inputSchema: jsonSchema({}),
    handler: async () => getExpenseAnalytics(),
  },
  {
    name: "governance_timeline",
    description:
      "Event-sourced governance timeline for a Deep Work mission (lease-fenced runtime ledger, digests only), or the list of governed jobs when no mission id is given.",
    inputSchema: jsonSchema({ missionId: { type: "string", description: "Deep Work mission id (dwm_…); omit to list governed jobs." } }),
    handler: async (args) => {
      const missionId = typeof args.missionId === "string" && args.missionId.trim() ? args.missionId.trim() : undefined;
      if (missionId) {
        return { mirrorAvailable: governanceMirrorAvailable(), timeline: getGovernanceTimeline(missionId) };
      }
      return { mirrorAvailable: governanceMirrorAvailable(), jobs: listGovernedJobs(10) };
    },
  },
  {
    name: "security_status",
    description: "Security posture: lockdown state, active sessions, and tamper-evidence of the hash-chained audit log.",
    inputSchema: jsonSchema({}),
    handler: async () => ({
      lockdown: isSystemLockedDown(),
      lockdownMetadata: getLockdownMetadata(),
      activeSessions: getActiveSessionCount(),
      auditChain: verifyAuditLogIntegrity(),
      recentAudit: getRecentAuditLogs(10),
    }),
  },
  {
    name: "panic",
    description:
      "Engage the emergency panic circuit breaker: invalidate every session and control grant, terminate tracked subprocesses, and close relay sockets.",
    inputSchema: jsonSchema({ reason: { type: "string", maxLength: 200 } }),
    handler: async (args, actor) => {
      const reason =
        typeof args.reason === "string" && args.reason.trim()
          ? args.reason.trim().slice(0, 200)
          : "PANIC requested over MCP";
      return triggerGlobalLockdown(reason, `mcp:${actor}`);
    },
  },
  {
    name: "reset_lockdown",
    description: "Administrative reset of the panic lockdown (restores session and device granting).",
    inputSchema: jsonSchema({}),
    handler: async (_args, actor) => ({ reset: await resetGlobalLockdown(`mcp:${actor}`) }),
  },
  {
    name: "reverse_triage",
    description:
      "Reverse Lab static triage of one local artifact: format classification, SHA-256, entropy, structural inventory, literal extraction and security findings with explicit residual unknowns. Read-only — the artifact is never executed.",
    inputSchema: jsonSchema(
      { path: { type: "string", description: "Absolute local path of the artifact to triage." } },
      ["path"],
    ),
    handler: async (args) => {
      const artifactPath = typeof args.path === "string" ? args.path.trim() : "";
      if (!artifactPath) throw new Error("path is required.");
      const task = await analyzeArtifactPath(artifactPath);
      createReverseTask(getDatabase(), task);
      // Result firewall: identity, summary, findings and unknowns only.
      return {
        id: task.id,
        fileName: task.fileName,
        format: task.format,
        formatLabel: task.formatLabel,
        sizeBytes: task.sizeBytes,
        sha256: task.sha256,
        entropy: task.entropy,
        status: task.status,
        summary: task.summary,
        findings: task.findings.map((finding) => ({ severity: finding.severity, title: finding.title, detail: finding.detail })),
        unknowns: task.unknowns.map((unknown) => ({ question: unknown.question, severity: unknown.severity })),
        recordCount: task.records.length,
      };
    },
  },
  {
    name: "reverse_compare",
    description:
      "REA-style differential comparison of two Reverse Lab analysis tasks (by stored task id): byte identity, size/format deltas, structural and endpoint changes, and findings unique to either side.",
    inputSchema: jsonSchema(
      { leftId: { type: "string" }, rightId: { type: "string" } },
      ["leftId", "rightId"],
    ),
    handler: async (args) => {
      const leftId = String(args.leftId ?? "").trim();
      const rightId = String(args.rightId ?? "").trim();
      if (!leftId || !rightId) throw new Error("leftId and rightId are required.");
      if (leftId === rightId) throw new Error("Select two different analysis tasks to compare.");
      const database = getDatabase();
      const left = getReverseTask(database, leftId);
      if (!left) throw new Error(`No analysis task found for id: ${leftId}`);
      const right = getReverseTask(database, rightId);
      if (!right) throw new Error(`No analysis task found for id: ${rightId}`);
      return compareReverseTasks(left, right);
    },
  },
];

export const MCP_TOOL_DEFINITIONS = MCP_TOOLS.map((tool) => ({
  name: tool.name,
  description: tool.description,
  inputSchema: tool.inputSchema,
}));

type JsonRpcId = string | number | null;

const jsonRpcError = (id: JsonRpcId, code: number, message: string) => ({
  jsonrpc: "2.0",
  id,
  error: { code, message },
});

const jsonRpcResult = (id: JsonRpcId, result: unknown) => ({
  jsonrpc: "2.0",
  id,
  result,
});

export type McpHttpResponse = { status: number; body: unknown | null };

/**
 * Processes one JSON-RPC 2.0 message (MCP over HTTP transport).
 * Notifications and unknown-but-valid envelopes get HTTP 202 with no body.
 */
export async function processMcpMessage(raw: unknown, actor: string): Promise<McpHttpResponse> {
  const message = (raw && typeof raw === "object" ? raw : null) as {
    id?: unknown;
    method?: unknown;
    params?: unknown;
  } | null;
  if (!message || typeof message.method !== "string") {
    return { status: 400, body: jsonRpcError(null, -32600, "Invalid JSON-RPC 2.0 request.") };
  }
  const id: JsonRpcId =
    typeof message.id === "string" || typeof message.id === "number" || message.id === null
      ? message.id
      : null;
  const isNotification = message.id === undefined;

  switch (message.method) {
    case "initialize": {
      if (isNotification) return { status: 202, body: null };
      return {
        status: 200,
        body: jsonRpcResult(id, {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: MCP_SERVER_INFO,
        }),
      };
    }
    case "notifications/initialized":
      return { status: 202, body: null };
    case "ping":
      return isNotification ? { status: 202, body: null } : { status: 200, body: jsonRpcResult(id, {}) };
    case "tools/list":
      return { status: 200, body: jsonRpcResult(id, { tools: MCP_TOOL_DEFINITIONS }) };
    case "tools/call": {
      const params =
        message.params && typeof message.params === "object" && !Array.isArray(message.params)
          ? (message.params as Record<string, unknown>)
          : {};
      const name = String(params.name ?? "").trim();
      const tool = MCP_TOOLS.find((candidate) => candidate.name === name);
      if (!tool) {
        if (isNotification) return { status: 202, body: null };
        return { status: 200, body: jsonRpcError(id, -32602, `Unknown tool: ${name || "(missing name)"}`) };
      }
      const args =
        params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments)
          ? (params.arguments as Record<string, unknown>)
          : {};
      try {
        const result = await tool.handler(args, actor);
        if (isNotification) return { status: 202, body: null };
        return {
          status: 200,
          body: jsonRpcResult(id, {
            content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
            isError: false,
          }),
        };
      } catch (error) {
        if (isNotification) return { status: 202, body: null };
        return {
          status: 200,
          body: jsonRpcResult(id, {
            content: [
              { type: "text", text: error instanceof Error ? error.message : "Tool execution failed." },
            ],
            isError: true,
          }),
        };
      }
    }
    default:
      if (isNotification) return { status: 202, body: null };
      return { status: 200, body: jsonRpcError(id, -32601, `Method not found: ${message.method}`) };
  }
}
