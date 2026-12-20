import "server-only";

import { randomUUID } from "node:crypto";
import { getDatabase } from "@/lib/server/database";

// ---------------------------------------------------------------------------
// J.A.R.V.I.S. Crew — user-created specialist agents. Each agent carries a
// persona (system-prompt persona) and a capability set (whitelist of tool
// groups). Selecting an agent in chat routes the conversation through that
// persona and hides every tool outside its capability set, so a "Librarian"
// agent literally cannot actuate the mouse while an "Operator" agent can.
// ---------------------------------------------------------------------------

export type CrewCapability =
  | "all"
  | "device"
  | "code"
  | "media"
  | "tasks"
  | "research"
  | "knowledge"
  | "browser"
  | "subagents";

export type CrewAgent = {
  id: string;
  name: string;
  persona: string;
  capabilities: CrewCapability[];
  accent: string;
  enabled: boolean;
  createdAt: string;
};

export const CREW_CAPABILITIES: CrewCapability[] = [
  "all", "device", "code", "media", "tasks", "research", "knowledge", "browser", "subagents",
];

const CAPABILITY_TOOLS: Record<Exclude<CrewCapability, "all">, string[]> = {
  device: [
    "launch_application", "real_mouse_click", "real_mouse_scroll", "real_mouse_move", "real_mouse_drag", "real_keyboard_type", "computer_tool",
    "manage_window", "take_screenshot", "save_page_pdf", "get_system_status",
    "list_windows", "open_url", "open_new_tab", "find_and_open_file", "open_folder",
    "manage_processes", "minimize_all_windows", "restore_all_windows",
    "list_uia_elements", "uia_invoke", "uia_set_value",
  ],
  code: ["execute_command", "exec_py"],
  media: ["play_media", "control_media", "control_volume"],
  tasks: ["create_task", "list_tasks", "complete_task", "create_reminder", "get_reminders"],
  research: [
    "get_industry_news", "get_daily_brief", "get_mentions", "get_audience_stats",
    "research_papers", "start_background_job", "get_background_jobs",
    "analyze_web_page", "start_computer_mission", "run_computer_skill",
    "teach_computer_skill", "get_computer_status",
    "triage_artifact", "compare_artifacts",
  ],
  knowledge: [
    "create_mission_plan", "query_world_state", "remember_fact", "recall_memory",
    "set_collaboration_mode", "run_system_watchdog", "teach_task",
    "list_taught_tasks", "run_taught_task", "schedule_taught_task",
  ],
  browser: [
    "browser_agent_navigate", "browser_agent_click", "browser_agent_type",
    "browser_agent_snapshot", "browser_agent_screenshot",
  ],
  subagents: ["delegate_subagent"],
};

/** Tool names an agent with these capabilities may call. Empty result = everything. */
export function allowedToolsForCapabilities(capabilities: CrewCapability[]): Set<string> | null {
  if (!capabilities.length || capabilities.includes("all")) return null;
  const allowed = new Set<string>();
  for (const cap of capabilities) {
    for (const tool of CAPABILITY_TOOLS[cap as Exclude<CrewCapability, "all">] || []) {
      allowed.add(tool);
    }
  }
  return allowed;
}

const ACCENTS = ["#38bdf8", "#a78bfa", "#34d399", "#fbbf24", "#f472b6", "#f87171", "#2dd4bf"];

function ensureTable(): void {
  const database = getDatabase();
  database.exec(`
    CREATE TABLE IF NOT EXISTS jarvis_crew (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      persona TEXT NOT NULL,
      capabilities TEXT NOT NULL,
      accent TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );
  `);
}

function rowToAgent(row: Record<string, unknown>): CrewAgent {
  let capabilities: CrewCapability[] = [];
  try {
    const parsed = JSON.parse(String(row.capabilities || "[]"));
    if (Array.isArray(parsed)) {
      capabilities = parsed.filter((c: unknown) => CREW_CAPABILITIES.includes(c as CrewCapability));
    }
  } catch {
    capabilities = ["all"];
  }
  return {
    id: String(row.id),
    name: String(row.name),
    persona: String(row.persona),
    capabilities,
    accent: String(row.accent || ACCENTS[0]),
    enabled: Number(row.enabled) !== 0,
    createdAt: String(row.created_at),
  };
}

export function listCrewAgents(): CrewAgent[] {
  ensureTable();
  const rows = getDatabase().prepare("SELECT * FROM jarvis_crew ORDER BY created_at ASC").all() as unknown as Array<Record<string, unknown>>;
  return rows.map(rowToAgent);
}

export function getCrewAgent(id: string): CrewAgent | null {
  ensureTable();
  const row = getDatabase().prepare("SELECT * FROM jarvis_crew WHERE id = ?").get(id) as unknown as Record<string, unknown> | undefined;
  return row ? rowToAgent(row) : null;
}

function normalizeCapabilities(input: unknown): CrewCapability[] {
  if (!Array.isArray(input)) return ["all"];
  const caps = input
    .map((c) => String(c).toLowerCase().trim())
    .filter((c): c is CrewCapability => CREW_CAPABILITIES.includes(c as CrewCapability));
  return caps.length ? Array.from(new Set(caps)) : ["all"];
}

export function createCrewAgent(input: { name: string; persona: string; capabilities?: unknown; accent?: string }): CrewAgent {
  ensureTable();
  const name = (input.name || "").trim().slice(0, 60);
  if (!name) throw new Error("Agent name is required.");
  const persona = (input.persona || "").trim().slice(0, 4000);
  if (!persona) throw new Error("Agent persona (system instructions) is required.");
  const accent = ACCENTS.includes(input.accent || "") ? input.accent! : ACCENTS[Math.floor(Math.random() * ACCENTS.length)];
  const agent: CrewAgent = {
    id: `crew_${randomUUID().slice(0, 12)}`,
    name,
    persona,
    capabilities: normalizeCapabilities(input.capabilities),
    accent,
    enabled: true,
    createdAt: new Date().toISOString(),
  };
  getDatabase()
    .prepare("INSERT INTO jarvis_crew (id, name, persona, capabilities, accent, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(agent.id, agent.name, agent.persona, JSON.stringify(agent.capabilities), agent.accent, agent.enabled ? 1 : 0, agent.createdAt);
  return agent;
}

export function updateCrewAgent(id: string, patch: { name?: string; persona?: string; capabilities?: unknown; accent?: string; enabled?: boolean }): CrewAgent | null {
  const existing = getCrewAgent(id);
  if (!existing) return null;
  const next: CrewAgent = {
    ...existing,
    name: patch.name !== undefined ? (patch.name.trim().slice(0, 60) || existing.name) : existing.name,
    persona: patch.persona !== undefined ? (patch.persona.trim().slice(0, 4000) || existing.persona) : existing.persona,
    capabilities: patch.capabilities !== undefined ? normalizeCapabilities(patch.capabilities) : existing.capabilities,
    accent: patch.accent !== undefined && ACCENTS.includes(patch.accent) ? patch.accent : existing.accent,
    enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : existing.enabled,
  };
  getDatabase()
    .prepare("UPDATE jarvis_crew SET name = ?, persona = ?, capabilities = ?, accent = ?, enabled = ? WHERE id = ?")
    .run(next.name, next.persona, JSON.stringify(next.capabilities), next.accent, next.enabled ? 1 : 0, id);
  return next;
}

export function deleteCrewAgent(id: string): boolean {
  ensureTable();
  const res = getDatabase().prepare("DELETE FROM jarvis_crew WHERE id = ?").run(id);
  return Number(res.changes) > 0;
}
