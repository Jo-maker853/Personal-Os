import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";

const state = globalThis as typeof globalThis & { deepWorkExecutionSignal?: AsyncLocalStorage<AbortSignal> };
const context = state.deepWorkExecutionSignal ??= new AsyncLocalStorage<AbortSignal>();
export function currentExecutionSignal() { return context.getStore(); }
export function runWithExecutionSignal<T>(signal: AbortSignal | undefined, run: () => T): T {
  return signal ? context.run(signal, run) : run();
}
