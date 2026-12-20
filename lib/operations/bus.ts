import { EventEmitter } from 'node:events';
import { OperationalPlanDAG, ApprovalCard, AuditLogEntry, ActiveTelemetry } from './types';

export type OperationsEventType =
  | 'INTENT_INGESTED'
  | 'DAG_UPDATED'
  | 'APPROVAL_REQUESTED'
  | 'APPROVAL_RESOLVED'
  | 'APPROVAL_EXPIRED'
  | 'AUDIT_LOGGED'
  | 'TELEMETRY_UPDATED'
  | 'PANIC_STATE_CHANGED';

export type OperationsEventMessage = {
  type: OperationsEventType;
  payload: any;
  timestamp: string;
};

class OperationsBus extends EventEmitter {
  private static instance: OperationsBus;

  private constructor() {
    super();
    this.setMaxListeners(100);
  }

  public static getInstance(): OperationsBus {
    if (!OperationsBus.instance) {
      OperationsBus.instance = new OperationsBus();
    }
    return OperationsBus.instance;
  }

  public broadcast(type: OperationsEventType, payload: any): void {
    const msg: OperationsEventMessage = {
      type,
      payload,
      timestamp: new Date().toISOString(),
    };
    this.emit('operations_event', msg);
    this.emit(type, msg);
  }

  public subscribe(callback: (msg: OperationsEventMessage) => void): () => void {
    this.on('operations_event', callback);
    return () => {
      this.off('operations_event', callback);
    };
  }
}

export const operationsBus = OperationsBus.getInstance();
