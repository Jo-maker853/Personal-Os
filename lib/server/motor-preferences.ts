import "server-only";

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { defaultMotorPreferences, normalizeMotorPreferences, type MotorPreferences } from "@/lib/motor-preferences";

/**
 * Persistence for motor preferences — the operator's tuning of Jarvis's own
 * mouse & keyboard. Stored as JSON inside the Control Center data directory
 * (same root as the artifact vaults) with an atomic tmp+rename write, and
 * cached in-process with a short TTL so per-action reads never hit the disk.
 *
 * Self-contained on purpose: system-bridge imports this module, so it must not
 * import system-bridge back.
 */

function resolveMotorPrefsPath(): string {
  let base: string;
  const configured = process.env.CONTROL_CENTER_DATA_DIR?.trim();
  if (configured && path.isAbsolute(configured)) {
    base = configured;
  } else if (process.platform === "win32") {
    base = path.join(process.env.LOCALAPPDATA || process.env.APPDATA || tmpdir(), "Control Center");
  } else if (process.platform === "darwin") {
    base = path.join(process.env.HOME || tmpdir(), "Library", "Application Support", "Control Center");
  } else {
    base = path.join(process.env.XDG_DATA_HOME || path.join(process.env.HOME || tmpdir(), ".local", "share"), "control-center");
  }
  return path.join(base, "motor-preferences.json");
}

let cache: { prefs: MotorPreferences; loadedAt: number } | null = null;
const CACHE_TTL_MS = 3_000;

/** Reset memoized state — test hook only. */
export function resetMotorPreferencesCache(): void {
  cache = null;
}

export function getMotorPreferences(): MotorPreferences {
  if (cache && Date.now() - cache.loadedAt < CACHE_TTL_MS) return cache.prefs;
  let prefs = defaultMotorPreferences;
  try {
    const file = resolveMotorPrefsPath();
    if (existsSync(file)) {
      prefs = normalizeMotorPreferences(JSON.parse(readFileSync(file, "utf8")));
    }
  } catch {
    // Corrupt or unreadable store: fall back to defaults; next save repairs it.
    prefs = defaultMotorPreferences;
  }
  cache = { prefs, loadedAt: Date.now() };
  return prefs;
}

export function saveMotorPreferences(value: unknown): MotorPreferences {
  const prefs = normalizeMotorPreferences(value);
  const file = resolveMotorPrefsPath();
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmp, JSON.stringify(prefs, null, 2), "utf8");
    renameSync(tmp, file);
  } catch (error) {
    throw new Error(
      `Could not persist motor preferences: ${error instanceof Error ? error.message : "unknown error"}`,
    );
  }
  cache = { prefs, loadedAt: Date.now() };
  return prefs;
}

/** Restore factory defaults (still persisted, so every surface agrees). */
export function resetMotorPreferences(): MotorPreferences {
  return saveMotorPreferences(defaultMotorPreferences);
}
