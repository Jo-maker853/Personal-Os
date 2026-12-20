import "server-only";

// ---------------------------------------------------------------------------
// One-action-once guard. A single spoken utterance can reach the same effect
// through several surfaces (compound-command segments, a fast path plus the
// agentic loop, a client retry). Every side-effecting browser action claims
// its digest here first; an identical claim inside the TTL window is refused
// so "open YouTube" can never open two tabs.
// ---------------------------------------------------------------------------

const claims = new Map<string, number>();
let lastSweep = Date.now();

function sweep(now: number) {
  if (now - lastSweep < 30_000) return;
  lastSweep = now;
  for (const [key, ts] of claims) {
    if (now - ts > 10 * 60_000) claims.delete(key);
  }
}

/**
 * True when this exact (scope, digest) action was already claimed within
 * ttlMs — the caller should skip execution and report "already done".
 */
export function isDuplicateAction(scope: string, digest: string, ttlMs = 6_000): boolean {
  const now = Date.now();
  sweep(now);
  const key = `${scope}::${digest.toLowerCase()}`;
  const ts = claims.get(key);
  if (ts !== undefined && now - ts < ttlMs) return true;
  claims.set(key, now);
  return false;
}

/** Test hook: forget every claim. */
export function resetActionDedupe(): void {
  claims.clear();
}
