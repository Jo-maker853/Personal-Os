import { withControlRequest, ControlSessionError } from "@/lib/security/control-session";
import {
  executeShellCommand,
  launchApplication,
  manageWindow,
  realMouseClick,
  realMouseDrag,
  realMouseMove,
  realMouseScroll,
  realPressHotkey,
  realTypeText,
} from "@/lib/server/system-bridge";
import { uiaInvoke, uiaSetValue } from "@/lib/server/uia-adapter";
import { captureUiaObservation } from "@/lib/server/uia-observation";
import {
  browserAgentClick,
  browserAgentNavigate,
  browserAgentType,
  launchBrowserAgent,
} from "@/lib/server/browser-agent";
import { governControlAction } from "@/lib/server/runtime-governor";
import { settleAfterControlAction } from "@/lib/server/action-settler";

export const runtime = "nodejs";

/**
 * Non-streaming action broker. Streaming surfaces (Jarvis chat/voice) propose a
 * sensitive action with a digest; the UI confirms it once against
 * /api/control/session and replays the identical {tool, args} here. The
 * withControlRequest wrapper consumes the one-time approval receipt before this
 * handler runs, so a replayed or edited body is rejected upstream.
 */
const brokers: Record<string, (args: Record<string, unknown>) => Promise<unknown>> = {
  real_mouse_click: (args) =>
    realMouseClick(
      "takeover",
      typeof args.xNorm === "number" ? args.xNorm : undefined,
      typeof args.yNorm === "number" ? args.yNorm : undefined,
      args.button === "right" || args.button === "middle" ? args.button : "left",
      { double: Boolean(args.double) },
    ),
  real_keyboard_type: (args) =>
    args.hotkey
      ? realPressHotkey("takeover", String(args.hotkey))
      : realTypeText("takeover", String(args.text ?? "")),
  real_mouse_scroll: (args) =>
    realMouseScroll("takeover", typeof args.dyNorm === "number" && Number.isFinite(args.dyNorm) ? Math.max(-1440, Math.min(1440, args.dyNorm)) : 360),
  real_mouse_move: (args) => {
    if (typeof args.xNorm !== "number" || typeof args.yNorm !== "number") {
      return Promise.reject(new Error("real_mouse_move requires numeric xNorm and yNorm (0-1000)."));
    }
    return realMouseMove("takeover", args.xNorm, args.yNorm);
  },
  real_mouse_drag: (args) => {
    const coords = [args.x1, args.y1, args.x2, args.y2];
    if (coords.some((c) => typeof c !== "number" || !Number.isFinite(c))) {
      return Promise.reject(new Error("real_mouse_drag requires numeric x1, y1, x2, y2 (0-1000)."));
    }
    return realMouseDrag("takeover", coords[0] as number, coords[1] as number, coords[2] as number, coords[3] as number);
  },
  execute_command: (args) => executeShellCommand(String(args.command ?? ""), typeof args.cwd === "string" ? args.cwd : undefined),
  launch_application: (args) => launchApplication(String(args.app ?? "")),
  manage_window: (args) =>
    manageWindow(
      (typeof args.action === "string" ? args.action : "focus") as Parameters<typeof manageWindow>[0],
      String(args.title ?? ""),
      (typeof args.side === "string" ? args.side : "left") as Parameters<typeof manageWindow>[2],
    ),
  // uia_observe captures a fresh indexed element observation (Codex sky-style
  // element_index grounding). It is a pure read-only dump — no actuation — but
  // withControlRequest classifies risk by body.action, which this {tool, args}
  // broker never sends, so every broker call (including this one) is digest-
  // confirmed rather than silently misclassified as routine. One approval click
  // per observe is the accepted friction for a strictly safer default.
  uia_observe: (args) =>
    captureUiaObservation(typeof args.title === "string" ? args.title : undefined, {
      maxNodes: typeof args.maxNodes === "number" ? args.maxNodes : undefined,
    }),
  // Approval digests hash the exact {tool, args}, so an observationId/elementIndex
  // pair is replay-protected by construction: swapping the index or observation
  // changes the digest and forces a fresh confirmation before execution.
  uia_invoke: (args) =>
    uiaInvoke({
      title: typeof args.title === "string" ? args.title : undefined,
      automationId: typeof args.automationId === "string" ? args.automationId : undefined,
      name: typeof args.name === "string" ? args.name : undefined,
      observationId: typeof args.observationId === "string" ? args.observationId : undefined,
      elementIndex: typeof args.elementIndex === "number" ? args.elementIndex : undefined,
    }),
  uia_set_value: (args) =>
    uiaSetValue({
      title: typeof args.title === "string" ? args.title : undefined,
      automationId: typeof args.automationId === "string" ? args.automationId : undefined,
      name: typeof args.name === "string" ? args.name : undefined,
      value: String(args.value ?? ""),
      observationId: typeof args.observationId === "string" ? args.observationId : undefined,
      elementIndex: typeof args.elementIndex === "number" ? args.elementIndex : undefined,
    }),
  browser_agent_navigate: async (args) => {
    await launchBrowserAgent();
    return browserAgentNavigate(String(args.url ?? ""));
  },
  browser_agent_click: async (args) => {
    await launchBrowserAgent();
    return browserAgentClick(String(args.selector ?? ""));
  },
  browser_agent_type: async (args) => {
    await launchBrowserAgent();
    return browserAgentType(String(args.selector ?? ""), String(args.text ?? ""));
  },
};

async function handlePost(request: Request) {
  const raw = await request.text();
  let body: { tool?: unknown; args?: unknown };
  try {
    body = JSON.parse(raw);
  } catch {
    return Response.json({ ok: false, error: "Malformed broker request." }, { status: 400 });
  }

  const tool = typeof body.tool === "string" ? body.tool : "";
  const args = body.args && typeof body.args === "object" && !Array.isArray(body.args) ? body.args as Record<string, unknown> : {};
  const execute = brokers[tool];
  if (!execute) {
    return Response.json({ ok: false, error: `Tool '${tool || "(none)"}' has no approved broker handler.` }, { status: 400 });
  }

  try {
    // Governance gate: the runtime capability broker and invariant critic run
    // only once execution is imminent — after the approval digest was already
    // consumed upstream by withControlRequest — and never gate the
    // ACTION_CONFIRMATION_REQUIRED flow itself.
    const governance = governControlAction(tool, args);
    if (!governance.allowed) {
      return Response.json(
        { ok: false, code: governance.code, error: `Governance rejected this action: ${governance.reason}` },
        { status: 403 },
      );
    }
    const result = await execute(args);
    // Sky-inspired post-action settle evidence: never gates, never throws.
    const settle = await settleAfterControlAction(tool);
    return Response.json({ ok: true, result, settle });
  } catch (error) {
    if (error instanceof ControlSessionError) {
      return Response.json({ ok: false, error: error.message, code: error.code }, { status: error.status });
    }
    return Response.json({ ok: false, error: error instanceof Error ? error.message : "Broker execution failed." }, { status: 500 });
  }
}

export const POST = withControlRequest(handlePost, "device");
