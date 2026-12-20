import "server-only";

import { actionDigest, registerPendingControlAction } from "@/lib/security/control-session";
import { ControlSessionError } from "@/lib/security/control-session";
import type { DeviceApprovalProposal } from "@/lib/jarvis-types";

/**
 * Streaming routes propose; this broker (via POST /api/control/execute) executes.
 * A proposal digest binds the exact {tool, args} the UI will replay, so the
 * one-time receipt cannot be reused for a different action.
 */
export const ACTION_BROKER_ENDPOINT = "/api/control/execute";

function propose(tool: string, args: Record<string, unknown>, title: string, detail: string): DeviceApprovalProposal | null {
  const body = { tool, args };
  const digest = actionDigest(ACTION_BROKER_ENDPOINT, body);
  if (!registerPendingControlAction(digest)) return null;
  return { digest, endpoint: ACTION_BROKER_ENDPOINT, tool, args, title, detail };
}

/**
 * Converts a blocked sensitive bridge call into an approval proposal bound to
 * the current grant. Returns null for every other failure so callers fall back
 * to their normal error result.
 */
export function approvalProposalForTool(tool: string, err: unknown, args: Record<string, unknown>): DeviceApprovalProposal | null {
  if (!(err instanceof ControlSessionError) || err.code !== "ACTION_CONFIRMATION_REQUIRED") return null;
  switch (tool) {
    case "real_mouse_click": {
      const button = args.button === "right" || args.button === "middle" ? args.button : "left";
      const body = args.double
        ? { xNorm: args.xNorm, yNorm: args.yNorm, double: true }
        : { xNorm: args.xNorm, yNorm: args.yNorm, button };
      return propose(tool, body, args.double ? "Double-click at the mapped screen position" : `Click (${button}) at the mapped screen position`, "Moves the real cursor and clicks at the requested position in the focused application.");
    }
    case "real_keyboard_type": {
      if (args.hotkey) return propose(tool, { hotkey: args.hotkey }, `Press ${args.hotkey}`, "Sends the key combination to the application that currently has focus.");
      return propose(tool, { text: String(args.text ?? "") }, "Type text into the focused window", "Types the requested text into whatever window currently has focus. Check the target before approving.");
    }
    case "real_mouse_scroll": {
      const dy = typeof args.dyNorm === "number" && Number.isFinite(args.dyNorm) ? Math.max(-1440, Math.min(1440, args.dyNorm)) : 360;
      return propose(tool, { dyNorm: dy }, `Scroll ${dy >= 0 ? "down" : "up"}`, "Rolls the real mouse wheel in the focused window using the operator's scroll preferences.");
    }
    case "real_mouse_move": {
      if (typeof args.xNorm !== "number" || typeof args.yNorm !== "number") return null;
      return propose(tool, { xNorm: args.xNorm, yNorm: args.yNorm }, "Move the real cursor", "Glides the real cursor to the requested position using the operator's motion preferences.");
    }
    case "real_mouse_drag": {
      const coords = [args.x1, args.y1, args.x2, args.y2];
      if (coords.some((c) => typeof c !== "number" || !Number.isFinite(c))) return null;
      return propose(tool, { x1: args.x1, y1: args.y1, x2: args.x2, y2: args.y2 }, "Drag with the real mouse", "Presses the left button, drags to the target point, and releases — selection and move gestures on the real device.");
    }
    case "execute_command": {
      const command = String(args.command ?? "").trim();
      if (!command) return null;
      return propose(tool, { command, ...(args.cwd ? { cwd: String(args.cwd) } : {}) }, "Run a shell command", command);
    }
    case "launch_application":
      return propose(tool, { app: String(args.app ?? "") }, `Launch ${String(args.app ?? "")}`, "Starts the requested application on this PC.");
    case "manage_window": {
      const winAction = typeof args.action === "string" && args.action !== "list" ? args.action : "focus";
      return propose(tool, { action: winAction, title: String(args.title ?? ""), side: typeof args.side === "string" ? args.side : "left" }, `${winAction.charAt(0).toUpperCase()}${winAction.slice(1)} a window`, `Applies "${winAction}" to the matching window on this PC.`);
    }
    case "uia_invoke": {
      const target = args.automationId ? `#${String(args.automationId)}` : String(args.name ?? "");
      if (!target) return null;
      return propose(tool, { automationId: args.automationId ? String(args.automationId) : undefined, name: args.name ? String(args.name) : undefined, title: args.title ? String(args.title) : undefined }, `Invoke "${target}" in the window`, "Activates the named control (button, menu item, link) via Windows UI Automation instead of raw coordinates.");
    }
    case "uia_set_value": {
      const target = args.automationId ? `#${String(args.automationId)}` : String(args.name ?? "");
      if (!target) return null;
      return propose(tool, { automationId: args.automationId ? String(args.automationId) : undefined, name: args.name ? String(args.name) : undefined, title: args.title ? String(args.title) : undefined, value: String(args.value ?? "") }, `Set "${target}" to the proposed text`, `Writes the exact text shown here into the field "${target}". Password fields are always refused.`);
    }
    case "browser_agent_navigate": {
      const url = String(args.url ?? "").trim();
      if (!url) return null;
      return propose(tool, { url }, `Open ${url.slice(0, 80)} in the isolated browser`, "Navigates the isolated headless browser agent to this exact http(s) URL. Your signed-in desktop browser is never touched.");
    }
    case "browser_agent_click": {
      const selector = String(args.selector ?? "").trim();
      if (!selector) return null;
      return propose(tool, { selector }, `Click "${selector.slice(0, 60)}" in the isolated browser`, "Clicks the matched element inside the isolated browser page.");
    }
    case "browser_agent_type": {
      const selector = String(args.selector ?? "").trim();
      if (!selector) return null;
      return propose(tool, { selector, text: String(args.text ?? "") }, `Type into "${selector.slice(0, 60)}" in the isolated browser`, `Types the exact text shown here into the isolated browser field "${selector}".`);
    }
    default:
      return null;
  }
}
