// Single source of truth for the emergency-stop state. Lives here instead of
// ./panic so control-session can gate grants on it without an import cycle:
// panic.ts already imports revokeAllControlGrants from control-session.
export type LockdownMetadata = {
  lockedDown: boolean;
  timestamp: number;
  terminatedProcesses: number;
  invalidatedSessions: boolean;
  reason: string;
  initiatedBy: string;
};

const globalState = globalThis as typeof globalThis & {
  agenticLockdownState?: { active: boolean; metadata: LockdownMetadata | null };
};
const state = globalState.agenticLockdownState ??= { active: false, metadata: null };

export function isSystemLockedDown(): boolean {
  return state.active;
}

export function getLockdownMetadata(): LockdownMetadata | null {
  return state.metadata;
}

export function setLockdownState(active: boolean, metadata: LockdownMetadata | null): void {
  state.active = active;
  state.metadata = metadata;
}
