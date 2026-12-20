import { AsyncLocalStorage } from "node:async_hooks";

type LeaseState = { owner?: string; context: AsyncLocalStorage<string>; pending: Set<Promise<unknown>> };
const root = globalThis as typeof globalThis & { deepWorkDesktopLease?: LeaseState };
const state = root.deepWorkDesktopLease ??= { context: new AsyncLocalStorage<string>(), pending: new Set<Promise<unknown>>() };

export class DesktopBusyError extends Error {
  readonly code = "DESKTOP_BUSY";
  constructor() { super("A Deep Work mission owns desktop control. Pause or cancel it before another automation changes the desktop."); }
}
export function assertDesktopOwnership() {
  if (state.owner && state.context.getStore() !== state.owner) throw new DesktopBusyError();
}
export function runWithDesktopOwner<T>(owner: string, run: () => T): T { return state.context.run(owner, run); }
export async function claimDesktopLease(owner: string) {
  if (state.owner && state.owner !== owner) throw new DesktopBusyError();
  state.owner = owner;
  // Drain already-running bridge work before the mission observes its starting state.
  await Promise.allSettled([...state.pending]);
}
export function releaseDesktopLease(owner: string) { if (state.owner === owner) state.owner = undefined; }
export function isDesktopLeased() { return Boolean(state.owner); }
export async function trackDesktopOperation<T>(run: () => Promise<T>, mutating = true): Promise<T> {
  if (mutating) assertDesktopOwnership();
  const pending = run();
  state.pending.add(pending);
  try { return await pending; } finally { state.pending.delete(pending); }
}
