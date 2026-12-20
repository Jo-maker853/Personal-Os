import "server-only";

import { getDatabase } from "@/lib/server/database";
import { isSystemLockedDown } from "@/lib/security/panic";
import { getCollaborationMode } from "./collaboration-modes";
import { getWorldFacts, listKernelEvents, listMissions } from "./kernel-store";
import type { MissionGraph, WorldStateFact } from "./types";

export type KernelPulse = {
  generatedAt: string;
  mode: ReturnType<typeof getCollaborationMode>;
  lockdown: boolean;
  counts: {
    activeMissions: number;
    pendingTasks: number;
    pendingCapabilities: number;
    memoryItems: number;
    evidenceClaims: number;
    recentEvents: number;
    watchdogIncidents: number;
  };
  missions: Array<{
    id: string;
    title: string;
    status: MissionGraph["status"];
    progressPercent: number;
    updatedAt: string;
  }>;
  worldState: WorldStateFact[];
  recentEvents: ReturnType<typeof listKernelEvents>;
};

function count(database: ReturnType<typeof getDatabase>, query: string): number {
  const row = database.prepare(query).get() as { count?: number } | undefined;
  return Number(row?.count || 0);
}

function missionProgress(mission: MissionGraph): number {
  if (mission.nodes.length === 0) return mission.status === "completed" ? 100 : 0;
  const completed = mission.nodes.filter((node) => node.status === "completed").length;
  return Math.round((completed / mission.nodes.length) * 100);
}

/**
 * Provides one bounded, read-only snapshot for operators and automation.
 * The response intentionally exposes facts and counts, not secrets or raw
 * capability parameters.
 */
export function getKernelPulse(): KernelPulse {
  const database = getDatabase();
  const missions = listMissions(database, 10);

  return {
    generatedAt: new Date().toISOString(),
    mode: getCollaborationMode(),
    lockdown: isSystemLockedDown(),
    counts: {
      activeMissions: count(
        database,
        "SELECT COUNT(*) AS count FROM kernel_missions WHERE status IN ('planning', 'executing', 'paused')",
      ),
      pendingTasks: count(
        database,
        "SELECT COUNT(*) AS count FROM kernel_tasks WHERE status IN ('pending', 'ready', 'in_progress', 'awaiting_approval')",
      ),
      pendingCapabilities: count(
        database,
        "SELECT COUNT(*) AS count FROM kernel_capability_grants WHERE revoked = 0 AND expires_at > datetime('now')",
      ),
      memoryItems: count(database, "SELECT COUNT(*) AS count FROM kernel_knowledge_memory"),
      evidenceClaims: count(database, "SELECT COUNT(*) AS count FROM kernel_evidence_graph"),
      recentEvents: count(
        database,
        "SELECT COUNT(*) AS count FROM kernel_event_bus WHERE timestamp >= datetime('now', '-24 hours')",
      ),
      watchdogIncidents: count(
        database,
        "SELECT COUNT(*) AS count FROM kernel_watchdog_incidents WHERE timestamp >= datetime('now', '-24 hours')",
      ),
    },
    missions: missions.map((mission) => ({
      id: mission.id,
      title: mission.title,
      status: mission.status,
      progressPercent: missionProgress(mission),
      updatedAt: mission.updatedAt,
    })),
    worldState: getWorldFacts(database).slice(0, 40),
    recentEvents: listKernelEvents(database, undefined, 20),
  };
}
