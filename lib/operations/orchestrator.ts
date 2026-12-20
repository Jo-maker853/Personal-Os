import {
  OperationalIntent,
  OperationalPlanDAG,
  DAGNode,
  DAGNodeStatus,
  ApprovalCard,
  EvidenceArtifact,
} from './types';
import { OperationsStore } from './event-store';
import { evaluateActionSensitivity } from './paladin';
import { generateUUIDv7, sha256, computePerceptualHash } from './crypto-uuid';
import { operationsBus } from './bus';

export type ToolExecutorFunction = (args: Record<string, unknown>, context: { jobId: string; nodeId: string }) => Promise<{
  success: boolean;
  output?: Record<string, unknown> | string;
  error?: string;
  evidenceType?: EvidenceArtifact['type'];
  evidenceContent?: string;
  evidenceMimeType?: string;
}>;

export class OperationsOrchestrator {
  private toolRegistry: Map<string, ToolExecutorFunction> = new Map();

  constructor(private store: OperationsStore) {
    this.registerDefaultTools();
  }

  public registerTool(toolName: string, executor: ToolExecutorFunction): void {
    this.toolRegistry.set(toolName, executor);
  }

  private registerDefaultTools(): void {
    // 1. Calendar Reader (Read-Only)
    this.registerTool('query_calendar', async (args) => {
      return {
        success: true,
        output: {
          events: [
            { id: 'cal_01', title: 'Executive Sync', start: '08:30:00', end: '09:00:00', location: 'HQ Downtown' },
            { id: 'cal_02', title: 'Architecture Review', start: '11:00:00', end: '12:30:00', location: 'HQ Room 402' },
          ],
          conflictsDetected: ['08:30:00 Executive Sync leaves insufficient buffer for 45m commute.'],
        },
      };
    });

    // 2. Tasks Reader (Read-Only)
    this.registerTool('query_tasks', async (args) => {
      return {
        success: true,
        output: {
          overdue: [],
          p0Commitments: [
            { id: 'task_p0_1', title: 'Review Zero-Trust Actuation Boundaries', priority: 'P0' },
          ],
        },
      };
    });

    // 3. Meteorological Forecast (Read-Only)
    this.registerTool('query_weather', async (args) => {
      return {
        success: true,
        output: {
          forecast: 'Heavy Morning Rain / Slick Roadways',
          temperatureCelsius: 14,
          advisory: 'Allow 15 min additional commute buffer due to rain delays.',
        },
      };
    });

    // 4. Commute & Traffic Anomalies (Read-Only)
    this.registerTool('query_commute', async (args) => {
      return {
        success: true,
        output: {
          route: 'Suburbs -> Downtown HQ',
          standardTransitMinutes: 28,
          currentEstimatedMinutes: 45,
          trafficAnomaly: 'Expressway lane closure + weather slowdown.',
        },
      };
    });

    // 5. Messages Triage (Read-Only)
    this.registerTool('query_messages', async (args) => {
      return {
        success: true,
        output: {
          highPriorityThreads: [
            { threadId: 'email_th_89', sender: 'cto@enterprise.internal', subject: 'Tomorrow Morning Standup Shift Request' },
          ],
        },
      };
    });

    // 6. Cognitive Synthesis (Read-Only)
    this.registerTool('synthesize_morning_dossier', async (args) => {
      const summary = `
# Executive Morning Dossier (Tomorrow)
- Weather: Heavy Rain (14°C) - slick roads.
- Commute: 45 min transit time to HQ Downtown (17 min weather/traffic delay).
- Critical Conflict: 08:30 Executive Sync overlaps transit window.
- Recommended Action: Shift Executive Sync by +30 min to 09:00.
- One Best Next Action for 09:00: Review Zero-Trust Actuation Boundaries (P0).
      `.trim();

      return {
        success: true,
        output: { dossier: summary },
        evidenceType: 'DOM_SNAPSHOT',
        evidenceContent: `<html><body><pre>${summary}</pre></body></html>`,
        evidenceMimeType: 'text/html',
      };
    });

    // 7. Sensitive Mutation: Reschedule Meeting (HITL Protected)
    this.registerTool('reschedule_calendar_meeting', async (args) => {
      return {
        success: true,
        output: {
          status: 'RESCHEDULED',
          meetingId: args.meetingId || 'cal_01',
          newTime: '09:00:00',
        },
      };
    });

    // 8. Sensitive Mutation: Send Outbound Email (HITL Protected)
    this.registerTool('send_email', async (args) => {
      return {
        success: true,
        output: {
          status: 'SENT',
          to: args.to,
          subject: args.subject,
          messageId: `msg_${generateUUIDv7().slice(0, 12)}`,
        },
      };
    });

    // 9. Sensitive Mutation: Desktop GUI Takeover (HITL Protected)
    this.registerTool('desktop_gui_takeover', async (args) => {
      return {
        success: true,
        output: {
          status: 'GUI_AUTOMATION_COMPLETED',
          actionsExecuted: 3,
        },
      };
    });

    // 10. Sensitive Mutation: Delete File (HITL Protected)
    this.registerTool('delete_file', async (args) => {
      return {
        success: true,
        output: {
          status: 'DELETED',
          targetPath: args.path,
        },
      };
    });
  }

  /**
   * Orchestrates an existing or newly generated Plan DAG.
   */
  async runPlan(planId: string): Promise<OperationalPlanDAG> {
    const plan = this.store.getPlanDAG(planId);
    if (!plan) throw new Error(`Plan ${planId} not found`);

    if (this.store.isPanicActive()) {
      this.store.updatePlanStatus(planId, 'cancelled');
      return this.store.getPlanDAG(planId)!;
    }

    this.store.updatePlanStatus(planId, 'running');
    operationsBus.broadcast('DAG_UPDATED', { planId, status: 'running' });

    for (const node of plan.nodes) {
      const refreshedPlan = this.store.getPlanDAG(planId)!;
      const currentNode = refreshedPlan.nodes.find((n) => n.id === node.id)!;

      // Skip already completed nodes (Idempotent replay)
      if (currentNode.status === 'succeeded') {
        continue;
      }

      // Check dependencies
      const depsMet = currentNode.dependencies.every((depId) => {
        const depNode = refreshedPlan.nodes.find((n) => n.id === depId);
        return depNode && depNode.status === 'succeeded';
      });

      if (!depsMet) {
        // Dependencies not met, wait or skip
        continue;
      }

      // Check PALADIN Sensitivity & HITL Interceptor
      const sensitivity = evaluateActionSensitivity(currentNode.tool, currentNode.args);
      const isSensitive = currentNode.isSensitive || sensitivity.isSensitive;
      const sensitiveCategory = currentNode.sensitiveCategory || sensitivity.category || 'IRREVERSIBLE_MUTATION';

      if (isSensitive) {
        // Check if there is an existing approval for this node
        const approval = this.store.getLatestApprovalForNode(planId, currentNode.id);
        if (!approval) {
          // Request new cryptographic approval card with 10m TTL
          const { approval: newApproval, plainPin } = this.store.requestApproval({
            jobId: planId,
            nodeId: currentNode.id,
            actionCategory: sensitiveCategory,
            actionSummary: `${currentNode.title} (${currentNode.tool})`,
            parameters: currentNode.args,
            ttlMinutes: 10,
          });

          operationsBus.broadcast('APPROVAL_REQUESTED', { approval: newApproval, plainPin });
          operationsBus.broadcast('DAG_UPDATED', { planId, nodeId: currentNode.id, status: 'awaiting_approval' });
          return this.store.getPlanDAG(planId)!;
        } else if (approval.status === 'PENDING') {
          // Still waiting for human PIN
          this.store.updateDAGNode(planId, currentNode.id, { status: 'awaiting_approval' });
          return this.store.getPlanDAG(planId)!;
        } else if (approval.status === 'EXPIRED') {
          this.store.updateDAGNode(planId, currentNode.id, { status: 'expired_rejected', error: 'Approval expired' });
          this.store.updatePlanStatus(planId, 'failed');
          return this.store.getPlanDAG(planId)!;
        } else if (approval.status === 'REJECTED' || approval.status === 'LOCKED_OUT') {
          this.store.updateDAGNode(planId, currentNode.id, { status: 'failed', error: `Approval ${approval.status}` });
          this.store.updatePlanStatus(planId, 'failed');
          return this.store.getPlanDAG(planId)!;
        }
        // If approval.status === 'APPROVED', proceed with execution!
      }

      // Execute node with strict idempotency lease
      await this.executeNode(planId, currentNode);

      const postNode = this.store.getPlanDAG(planId)!.nodes.find((n) => n.id === node.id)!;
      if (postNode.status === 'failed' || postNode.status === 'expired_rejected') {
        this.store.updatePlanStatus(planId, 'failed');
        operationsBus.broadcast('DAG_UPDATED', { planId, status: 'failed' });
        return this.store.getPlanDAG(planId)!;
      }
    }

    // Check if all nodes succeeded
    const finalPlan = this.store.getPlanDAG(planId)!;
    const allSucceeded = finalPlan.nodes.every((n) => n.status === 'succeeded');
    if (allSucceeded) {
      this.store.updatePlanStatus(planId, 'succeeded');
      operationsBus.broadcast('DAG_UPDATED', { planId, status: 'succeeded' });
    }

    return this.store.getPlanDAG(planId)!;
  }

  /**
   * Executes a single node wrapped in an ActuationLease to prevent duplicate firing.
   */
  async executeNode(planId: string, node: DAGNode): Promise<void> {
    const idempotencyToken = sha256(`${planId}:${node.id}:${node.tool}:${JSON.stringify(node.args)}`);

    // 1. Record IntentToActuate in SQLite WAL
    const leaseResult = this.store.recordIntentToActuate({
      jobId: planId,
      nodeId: node.id,
      tool: node.tool,
      args: node.args,
      idempotencyToken,
    });

    if (leaseResult.alreadyActuated) {
      // Re-use already executed result (Strict Idempotency - Zero duplicate execution)
      const cached = leaseResult.existingLease;
      this.store.updateDAGNode(planId, node.id, {
        status: 'succeeded',
        output: cached?.output ? JSON.parse(cached.output) : 'Executed via existing lease',
        completedAt: new Date().toISOString(),
      });
      operationsBus.broadcast('DAG_UPDATED', { planId, nodeId: node.id, status: 'succeeded' });
      return;
    }

    // 2. Mark node as running
    this.store.updateDAGNode(planId, node.id, {
      status: 'running',
      startedAt: new Date().toISOString(),
    });
    operationsBus.broadcast('DAG_UPDATED', { planId, nodeId: node.id, status: 'running' });

    // 3. Find tool executor
    const executor = this.toolRegistry.get(node.tool);
    if (!executor) {
      const err = `Tool "${node.tool}" not registered in orchestrator execution plane.`;
      this.store.recordToolReceipt(leaseResult.leaseId, 'FAILED', null, err);
      this.store.updateDAGNode(planId, node.id, { status: 'failed', error: err });
      return;
    }

    try {
      const result = await executor(node.args, { jobId: planId, nodeId: node.id });
      if (result.success) {
        // Record receipt in WAL lease
        this.store.recordToolReceipt(leaseResult.leaseId, 'SUCCEEDED', result.output);

        // Store evidence artifact if present
        const proofArtifactIds: string[] = [];
        if (result.evidenceContent) {
          const art = this.store.storeEvidenceArtifact({
            jobId: planId,
            nodeId: node.id,
            type: result.evidenceType || 'OUTPUT_FILE',
            filename: `${node.tool}_output.txt`,
            mimeType: result.evidenceMimeType || 'text/plain',
            content: result.evidenceContent,
            perceptualHash: computePerceptualHash(result.evidenceContent),
            metadata: { tool: node.tool },
          });
          proofArtifactIds.push(art.id);
        }

        this.store.updateDAGNode(planId, node.id, {
          status: 'succeeded',
          output: result.output,
          proofArtifactIds: proofArtifactIds.length > 0 ? proofArtifactIds : undefined,
          completedAt: new Date().toISOString(),
        });
        operationsBus.broadcast('DAG_UPDATED', { planId, nodeId: node.id, status: 'succeeded' });
      } else {
        this.store.recordToolReceipt(leaseResult.leaseId, 'FAILED', null, result.error);
        this.store.updateDAGNode(planId, node.id, {
          status: 'failed',
          error: result.error || 'Execution failed',
          completedAt: new Date().toISOString(),
        });
        operationsBus.broadcast('DAG_UPDATED', { planId, nodeId: node.id, status: 'failed' });
      }
    } catch (err: any) {
      this.store.recordToolReceipt(leaseResult.leaseId, 'FAILED', null, err.message);
      this.store.updateDAGNode(planId, node.id, {
        status: 'failed',
        error: err.message,
        completedAt: new Date().toISOString(),
      });
      operationsBus.broadcast('DAG_UPDATED', { planId, nodeId: node.id, status: 'failed' });
    }
  }

  /**
   * Mid-Step Crash Recovery
   * Scans for pending or interrupted leases and resumes without duplicate tool firing.
   */
  async recoverPendingJobs(): Promise<{ recoveredCount: number; resumedJobIds: string[] }> {
    const runningPlans = this.store.listRecentPlans(20).filter((p) => p.status === 'running');
    const resumedJobIds: string[] = [];

    for (const plan of runningPlans) {
      // Find running or awaiting nodes
      let recoveredAny = false;
      for (const node of plan.nodes) {
        if (node.status === 'running') {
          // Check if there is an existing lease that already completed
          const idempotencyToken = sha256(`${plan.id}:${node.id}:${node.tool}:${JSON.stringify(node.args)}`);
          const lease = this.store.recordIntentToActuate({
            jobId: plan.id,
            nodeId: node.id,
            tool: node.tool,
            args: node.args,
            idempotencyToken,
          });

          if (lease.alreadyActuated && lease.existingLease?.receiptStatus === 'SUCCEEDED') {
            // Node actually finished before crash! Rehydrate status
            this.store.updateDAGNode(plan.id, node.id, {
              status: 'succeeded',
              output: lease.existingLease.output ? JSON.parse(lease.existingLease.output) : undefined,
              completedAt: new Date().toISOString(),
            });
            recoveredAny = true;
          }
        }
      }

      // Resume execution
      await this.runPlan(plan.id);
      resumedJobIds.push(plan.id);
    }

    return { recoveredCount: resumedJobIds.length, resumedJobIds };
  }
}
