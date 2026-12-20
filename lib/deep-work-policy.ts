import type { DeepWorkAgent } from "@/lib/server/deep-work-store";

// Enforced at dispatch as well as shown to the model.
export const DEEP_WORK_TOOLS: Record<DeepWorkAgent, readonly string[]> = {
  researcher: ["research_papers", "analyze_web_page", "get_industry_news", "browser_agent_navigate", "browser_agent_snapshot", "recall_memory"],
  journalist: ["save_document", "research_papers", "analyze_web_page", "get_industry_news", "recall_memory"],
  engineer: ["exec_py", "save_document", "find_and_open_file", "open_folder", "get_system_status", "manage_processes", "list_windows", "list_uia_elements", "take_screenshot"],
  operator: ["launch_application", "find_and_open_file", "open_folder", "manage_window", "list_windows", "real_mouse_click", "real_mouse_scroll", "real_mouse_move", "real_mouse_drag", "real_keyboard_type", "list_uia_elements", "uia_invoke", "take_screenshot", "browser_agent_navigate", "browser_agent_snapshot", "browser_agent_click", "browser_agent_type"],
  analyst: ["exec_py", "save_document", "find_and_open_file", "open_folder", "get_system_status", "research_papers", "analyze_web_page", "recall_memory", "take_screenshot"],
  synthesist: ["save_document", "recall_memory"],
};

export const DESKTOP_WORK_TOOLS = new Set(["exec_py", "find_and_open_file", "open_folder", "launch_application", "manage_window", "real_mouse_click", "real_mouse_scroll", "real_mouse_move", "real_mouse_drag", "real_keyboard_type", "uia_invoke", "browser_agent_click", "browser_agent_type"]);
export const OBSERVATION_TOOLS = new Set(["list_windows", "list_uia_elements", "take_screenshot", "browser_agent_snapshot", "recall_memory"]);
export const EFFECT_WORK_TOOLS = new Set([...DESKTOP_WORK_TOOLS, "save_document"]);
/** Specialists whose acceptance is a persisted artifact — the engine nudges them
 * back to work when they declare completion with narrative but no tool evidence. */
export const ARTIFACT_SPECIALISTS: ReadonlySet<DeepWorkAgent> = new Set(["journalist", "engineer", "analyst", "synthesist"]);

export function canonicalDeepWorkArguments(value: unknown): string {
  const stable = (item: unknown): unknown => Array.isArray(item) ? item.map(stable)
    : item && typeof item === "object" ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)).map(([key, data]) => [key, stable(data)])) : item;
  return JSON.stringify(stable(value));
}

export function deepWorkToolAllowed(agent: DeepWorkAgent, tool: string, args: Record<string, unknown>): boolean {
  return DEEP_WORK_TOOLS[agent].includes(tool) && (tool !== "manage_processes" || args.action === "list")
    && (tool !== "manage_window" || ["focus", "minimize", "maximize", "restore", "list"].includes(String(args.action)));
}

export function stageEvidenceFailure(successfulTools: string[], output: string): string | undefined {
  if (!successfulTools.length) return "No tool succeeded. A narrative alone cannot verify a stage.";
  if (!/^STAGE RESULT:/im.test(output)) return "The stage did not declare completion within its step budget.";
  return undefined;
}

export function normalizeDeepWorkBudget(value: unknown): number {
  if (value === undefined) return 240;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 15 || value > 480) {
    throw new Error("Mission budget must be an integer from 15 to 480 minutes.");
  }
  return value;
}
