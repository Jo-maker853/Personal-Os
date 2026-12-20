import "server-only";

import { getDatabase } from "@/lib/server/database";
import { OperationsStore, initializeOperationsStore } from "./event-store";
import { OperationsOrchestrator } from "./orchestrator";
import { OperationsIngressRouter } from "./ingress";

declare global {
  var operationsStoreInstance: OperationsStore | undefined;
  var operationsOrchestratorInstance: OperationsOrchestrator | undefined;
  var operationsRouterInstance: OperationsIngressRouter | undefined;
}

export function getOperationsStore(): OperationsStore {
  if (!globalThis.operationsStoreInstance) {
    const db = getDatabase();
    initializeOperationsStore(db);
    globalThis.operationsStoreInstance = new OperationsStore(db);
  }
  return globalThis.operationsStoreInstance;
}

export function getOperationsOrchestrator(): OperationsOrchestrator {
  if (!globalThis.operationsOrchestratorInstance) {
    const store = getOperationsStore();
    globalThis.operationsOrchestratorInstance = new OperationsOrchestrator(store);
  }
  return globalThis.operationsOrchestratorInstance;
}

export function getOperationsRouter(): OperationsIngressRouter {
  if (!globalThis.operationsRouterInstance) {
    const store = getOperationsStore();
    globalThis.operationsRouterInstance = new OperationsIngressRouter(store);
  }
  return globalThis.operationsRouterInstance;
}
