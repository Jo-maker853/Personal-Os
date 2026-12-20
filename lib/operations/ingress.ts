import {
  OperationalIntent,
  OriginChannel,
  ApprovalCardStatus,
  TodayOperationalSummary,
} from './types';
import { OperationsStore } from './event-store';
import { analyzeAndSanitizeInput } from './paladin';
import { generateUUIDv7, sha256 } from './crypto-uuid';
import { operationsBus } from './bus';
import { triggerGlobalLockdown, isSystemLockedDown } from '../security/panic';

export interface IngressPayload {
  channel: OriginChannel;
  senderId: string;
  rawInput: string;
  contextPointers?: {
    calendarEventIds?: string[];
    taskIds?: string[];
    emailThreadIds?: string[];
    filePaths?: string[];
  };
  idempotencyKey?: string;
  isExternalSource?: boolean;
}

export type IngressRoutingResult = {
  handled: boolean;
  action: 'COMMAND_FAST_PATH' | 'ORCHESTRATED_JOB' | 'DUPLICATE_IGNORED' | 'BLOCKED_BY_PANIC';
  intent?: OperationalIntent;
  message: string;
  data?: Record<string, unknown>;
};

export class OperationsIngressRouter {
  constructor(private store: OperationsStore) {}

  /**
   * Universal Ingress Pipeline
   * Ingests from WhatsApp, Desktop IPC, Mobile Web, or Cron.
   */
  async routeIngress(payload: IngressPayload): Promise<IngressRoutingResult> {
    const rawText = (payload.rawInput || '').trim();
    const cleanText = rawText.toUpperCase();

    // 1. Check Global Panic Switch (Blocks everything except PANIC RESET)
    const isPanic = this.store.isPanicActive();
    if (isPanic && cleanText !== 'PANIC RESET' && cleanText !== 'RESET PANIC') {
      return {
        handled: true,
        action: 'BLOCKED_BY_PANIC',
        message: 'Global Panic Switch is ACTIVE. All ingestion and execution suspended.',
      };
    }

    // 2. Command Fast-Path: PANIC
    if (cleanText === 'PANIC' || cleanText === 'EMERGENCY STOP') {
      const reason = `Triggered via ${payload.channel} by ${payload.senderId}`;
      // Same canonical lockdown as the dashboard: revoke every session/grant,
      // kill subprocesses, close relays, and block all actuators.
      await triggerGlobalLockdown(reason, payload.senderId);
      this.store.triggerPanicSwitch(reason, payload.senderId);
      operationsBus.broadcast('PANIC_STATE_CHANGED', { active: true });
      return {
        handled: true,
        action: 'COMMAND_FAST_PATH',
        message: 'EMERGENCY STOP ENGAGED. All device sessions revoked and every actuator blocked until an authorized operator recovers the host locally.',
      };
    }

    // 3. Command Fast-Path: PANIC RESET
    if (cleanText === 'PANIC RESET' || cleanText === 'RESET PANIC') {
      // Recovery from a real lockdown requires the local recovery ceremony on
      // the host; a chat message can never lift the emergency stop.
      if (isSystemLockedDown()) {
        return {
          handled: true,
          action: 'BLOCKED_BY_PANIC',
          message: 'Emergency stop is engaged on the host. Recovery requires an authorized operator at the PC.',
        };
      }
      this.store.resetPanicSwitch();
      operationsBus.broadcast('PANIC_STATE_CHANGED', { active: false });
      return {
        handled: true,
        action: 'COMMAND_FAST_PATH',
        message: 'Global Panic Switch reset. Autonomous execution re-enabled.',
      };
    }

    // 4. Command Fast-Path: APPROVE <PIN>
    const approveMatch = rawText.match(/^APPROVE\s+([A-Z0-9]{4,10})/i);
    if (approveMatch) {
      const pin = approveMatch[1].trim().toUpperCase();
      const pendingApprovals = this.store.listPendingApprovals();
      if (pendingApprovals.length === 0) {
        return {
          handled: true,
          action: 'COMMAND_FAST_PATH',
          message: 'No pending sensitive operations awaiting approval.',
        };
      }

      // Try verifying across pending approvals (or match target)
      let resolved = false;
      let lastMsg = 'Invalid approval PIN';
      for (const approval of pendingApprovals) {
        const res = this.store.evaluateApprovalPIN(approval.approvalId, pin);
        if (res.status === 'APPROVED') {
          operationsBus.broadcast('APPROVAL_RESOLVED', { approvalId: approval.approvalId, status: 'APPROVED' });
          return {
            handled: true,
            action: 'COMMAND_FAST_PATH',
            message: `Cryptographic approval verified for "${approval.actionSummary}". Action authorized.`,
            data: { approvalId: approval.approvalId, status: 'APPROVED' },
          };
        }
        lastMsg = res.message;
      }

      return {
        handled: true,
        action: 'COMMAND_FAST_PATH',
        message: `Approval failed: ${lastMsg}`,
      };
    }

    // 5. Command Fast-Path: REJECT <PIN>
    const rejectMatch = rawText.match(/^(REJECT|CANCEL)\s+([A-Z0-9]{4,10})?/i);
    if (rejectMatch) {
      const pendingApprovals = this.store.listPendingApprovals();
      if (pendingApprovals.length > 0) {
        const target = pendingApprovals[0];
        this.store.rejectApproval(target.approvalId, `Rejected via ${payload.channel}`);
        operationsBus.broadcast('APPROVAL_RESOLVED', { approvalId: target.approvalId, status: 'REJECTED' });
        return {
          handled: true,
          action: 'COMMAND_FAST_PATH',
          message: `Operation "${target.actionSummary}" rejected and aborted.`,
          data: { approvalId: target.approvalId, status: 'REJECTED' },
        };
      }
      return {
        handled: true,
        action: 'COMMAND_FAST_PATH',
        message: 'No pending approvals to reject.',
      };
    }

    // 6. Command Fast-Path: STATUS
    if (cleanText === 'STATUS' || cleanText === 'PING') {
      const summary = this.store.getTodayOperationalSummary();
      return {
        handled: true,
        action: 'COMMAND_FAST_PATH',
        message: `POC Status: ${summary.activeTelemetry.activeJobCount} active jobs, ${summary.activeTelemetry.pendingApprovalsCount} pending approvals, Panic: ${summary.activeTelemetry.panicActive ? 'ACTIVE' : 'OFF'}`,
        data: summary as unknown as Record<string, unknown>,
      };
    }

    // 7. Standard Operational Intent Normalization & Ingress
    const intentId = generateUUIDv7();
    const idempotencyKey = payload.idempotencyKey || sha256(`${payload.channel}:${payload.senderId}:${payload.rawInput}`);

    // PALADIN Untrusted Data & Injection Analysis
    const injectionAnalysis = analyzeAndSanitizeInput(rawText, payload.isExternalSource);
    const isUntrusted = payload.isExternalSource || injectionAnalysis.isInjectionAttempt;

    const intent: OperationalIntent = {
      intentId,
      originChannel: payload.channel,
      senderId: payload.senderId,
      rawInput: rawText,
      normalizedGoal: injectionAnalysis.isInjectionAttempt ? injectionAnalysis.sanitizedText : rawText,
      contextPointers: payload.contextPointers || {},
      idempotencyKey,
      receivedAt: new Date().toISOString(),
      isUntrusted,
    };

    const ingressResult = this.store.ingestIntent(intent);
    if (ingressResult.duplicate) {
      return {
        handled: true,
        action: 'DUPLICATE_IGNORED',
        intent: ingressResult.intent,
        message: `Duplicate intent recognized via idempotency key "${idempotencyKey}". State preserved without re-firing.`,
      };
    }

    operationsBus.broadcast('INTENT_INGESTED', intent);

    return {
      handled: true,
      action: 'ORCHESTRATED_JOB',
      intent,
      message: injectionAnalysis.isInjectionAttempt
        ? 'Adversarial payload intercepted by PALADIN: isolated as passive evidence.'
        : `Operational Intent accepted and queued for execution: "${intent.normalizedGoal}"`,
      data: {
        isUntrusted,
        injectionAnalysis,
      },
    };
  }
}
