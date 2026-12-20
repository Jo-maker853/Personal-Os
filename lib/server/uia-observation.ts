import "server-only";

import { randomUUID } from "node:crypto";
import { SystemBridgeError } from "@/lib/server/system-bridge";
import type { UiaElementSnapshot } from "@/lib/server/uia-adapter";

/**
 * Observation session cache for "observe → act by index" grounding, adapted
 * from the design of OpenAI Codex's @oai/sky computer-use runtime (indexed
 * accessibility elements from the latest observation instead of stale
 * coordinate guesses).
 *
 * captureUiaObservation dumps a window's UI Automation controls once, assigns
 * each element a stable 1-based index, and keeps the session in a bounded,
 * expiring in-memory cache. uiaInvoke/uiaSetValue later resolve an
 * (observationId, elementIndex) pair back to the concrete AutomationId/name +
 * window title before running the existing automationId-or-name actuation
 * path, so the model can never act on a stale element identity: the index is
 * only meaningful for the window and snapshot it was captured against.
 *
 * The store is process-local (grants and desktop leases already are) and holds
 * no element values or secrets — the dump layer never reads values.
 */

export const UIA_OBSERVATION_TTL_MS = 10 * 60_000;
export const UIA_MAX_OBSERVATIONS = 8;

/** Compact per-element view returned to the model (no rects or class names). */
export type UiaObservationElement = {
  index: number;
  automationId: string;
  name: string;
  type: string;
  enabled: boolean;
  invoke: boolean;
  value: boolean;
  password: boolean;
};

export type UiaObservation = {
  observationId: string;
  windowTitle: string;
  elementCount: number;
  elements: UiaObservationElement[];
  createdAt: number;
};

/** What actuation needs after resolving an index: the identity plus its window. */
export type UiaResolvedTarget = {
  automationId: string;
  name: string;
  windowTitle: string;
  invoke: boolean;
  value: boolean;
  password: boolean;
};

export type UiaDumpArgs = { title?: string; maxNodes?: number };

export type UiaDumpFn = (args: UiaDumpArgs) => Promise<{ window: string; count: number; elements: UiaElementSnapshot[] }>;

export type UiaCaptureOptions = {
  /** Dump override; injectable for tests so no PowerShell is ever spawned. */
  dump?: UiaDumpFn;
  /** Injectable clock for TTL/eviction tests. */
  now?: () => number;
  /** Session time-to-live in ms (default 10 minutes). */
  ttlMs?: number;
  /** Maximum stored observations; the oldest is evicted beyond this (default 8). */
  maxObservations?: number;
  /** Bound on dumped nodes, forwarded to the dump (the dump clamps it). */
  maxNodes?: number;
};

type StoredObservation = {
  observationId: string;
  windowTitle: string;
  elements: UiaElementSnapshot[];
  createdAt: number;
};

const globalState = globalThis as typeof globalThis & { agenticUiaObservations?: Map<string, StoredObservation> };
// Insertion-ordered; eviction removes the smallest createdAt, stale pruning runs
// on every capture so expired sessions never shadow a fresh one.
const observations = (globalState.agenticUiaObservations ??= new Map<string, StoredObservation>());

/**
 * Production dump source. Imported dynamically to keep the module graph
 * one-directional (uia-adapter imports this module for index resolution; this
 * module must not import it back at load time).
 */
async function defaultDump(args: UiaDumpArgs): Promise<{ window: string; count: number; elements: UiaElementSnapshot[] }> {
  const { listUiaElements } = await import("@/lib/server/uia-adapter");
  return listUiaElements(args);
}

/**
 * Dumps the target window's controls into a fresh indexed observation session.
 * The observe access check happens inside the dump (listUiaElements asserts
 * observe scope); an injected dump skips it, which is test-only usage.
 */
export async function captureUiaObservation(title?: string, options: UiaCaptureOptions = {}): Promise<UiaObservation> {
  const { dump = defaultDump, now = Date.now, ttlMs = UIA_OBSERVATION_TTL_MS, maxObservations = UIA_MAX_OBSERVATIONS, maxNodes } = options;
  const result = await dump({ title: title?.trim() || undefined, maxNodes: typeof maxNodes === "number" ? maxNodes : undefined });

  const createdAt = now();
  const observationId = randomUUID();
  observations.set(observationId, {
    observationId,
    windowTitle: result.window ?? "",
    elements: result.elements ?? [],
    createdAt,
  });

  pruneObservations(now(), ttlMs, maxObservations);

  return {
    observationId,
    windowTitle: result.window ?? "",
    elementCount: (result.elements ?? []).length,
    elements: (result.elements ?? []).map((element, i) => ({
      index: i + 1,
      automationId: element.automationId,
      name: element.name,
      type: element.type,
      enabled: element.enabled,
      invoke: element.invoke,
      value: element.value,
      password: element.password,
    })),
    createdAt,
  };
}

function pruneObservations(nowMs: number, ttlMs: number, maxObservations: number): void {
  for (const [id, observation] of observations) {
    if (nowMs - observation.createdAt > ttlMs) observations.delete(id);
  }
  while (observations.size > maxObservations) {
    let oldestId: string | undefined;
    let oldestAt = Number.POSITIVE_INFINITY;
    for (const [id, observation] of observations) {
      if (observation.createdAt < oldestAt) {
        oldestAt = observation.createdAt;
        oldestId = id;
      }
    }
    if (!oldestId) break;
    observations.delete(oldestId);
  }
}

export type UiaResolveOptions = { now?: () => number; ttlMs?: number };

/**
 * Resolves (observationId, elementIndex) to the element's actuation identity.
 * Typed failures, never raw crashes:
 *  - UIA_OBSERVATION_NOT_FOUND: unknown observationId (never captured or evicted).
 *  - UIA_OBSERVATION_STALE: session exceeded its TTL; capture a fresh one.
 *  - UIA_ELEMENT_NOT_FOUND: index out of range / not a positive integer / the
 *    element carries neither AutomationId nor name so identity actuation is
 *    impossible (re-observe to pick a targetable element).
 */
export function resolveUiaElement(observationId: string, elementIndex: number, options: UiaResolveOptions = {}): UiaResolvedTarget {
  const { now = Date.now, ttlMs = UIA_OBSERVATION_TTL_MS } = options;
  const observation = observationId ? observations.get(observationId) : undefined;
  if (!observation) {
    throw new SystemBridgeError(
      "UIA_OBSERVATION_NOT_FOUND",
      "Unknown observationId. Capture a fresh element observation (uia_observe) before acting by index.",
      true,
    );
  }
  if (now() - observation.createdAt > ttlMs) {
    observations.delete(observationId);
    throw new SystemBridgeError(
      "UIA_OBSERVATION_STALE",
      "The element observation expired (older than 10 minutes). Capture a fresh observation before acting by index.",
      true,
    );
  }
  const index = typeof elementIndex === "number" && Number.isInteger(elementIndex) && elementIndex >= 1 ? elementIndex : 0;
  const element = observation.elements[index - 1];
  if (!element || (!element.automationId && !element.name)) {
    throw new SystemBridgeError(
      "UIA_ELEMENT_NOT_FOUND",
      `Element index ${elementIndex} cannot be targeted in observation ${observationId} (${observation.elements.length} elements, valid indices 1-${observation.elements.length}).${!element ? " Re-observe if the window changed." : " That element exposes neither AutomationId nor name, so it has no actuable identity."}`,
      false,
    );
  }
  return {
    automationId: element.automationId,
    name: element.name,
    windowTitle: observation.windowTitle,
    invoke: element.invoke,
    value: element.value,
    password: element.password,
  };
}
