import {
  OperationalIntent,
  OperationalPlanDAG,
  DAGNode,
  ApprovalCard,
} from '../types';
import { OperationsStore } from '../event-store';
import { OperationsOrchestrator } from '../orchestrator';
import { generateUUIDv7 } from '../crypto-uuid';
import { operationsBus } from '../bus';

/**
 * The "Prepare Tomorrow Morning" Autonomous Pipeline
 * Governed 4-phase lifecycle:
 * Phase 1: Multi-Source Context Gathering (Read-Only: Calendar, Tasks, Weather, Commute, Messages)
 * Phase 2: Cognitive Synthesis & Constraint Solving (Dossier & Conflict Detection)
 * Phase 3: Policy Gating & Human-in-the-Loop Interception (Expiring Cryptographic PIN)
 * Phase 4: Audited Execution & Response Loop (Owner Confirms -> Actuate; Rejects/Expires -> Abort mutations)
 */
export function buildMorningDossierDAG(intentId: string): DAGNode[] {
  const n1Id = `node_cal_${generateUUIDv7().slice(0, 8)}`;
  const n2Id = `node_tasks_${generateUUIDv7().slice(0, 8)}`;
  const n3Id = `node_weather_${generateUUIDv7().slice(0, 8)}`;
  const n4Id = `node_commute_${generateUUIDv7().slice(0, 8)}`;
  const n5Id = `node_msg_${generateUUIDv7().slice(0, 8)}`;
  const n6Id = `node_synth_${generateUUIDv7().slice(0, 8)}`;
  const n7Id = `node_resched_${generateUUIDv7().slice(0, 8)}`;
  const n8Id = `node_email_${generateUUIDv7().slice(0, 8)}`;

  return [
    // Phase 1: Read-Only Context Gathering
    {
      id: n1Id,
      title: 'Calendar Extraction',
      description: 'Extract tomorrow scheduled events, durations, and transit gap buffers',
      tool: 'query_calendar',
      args: { targetDate: 'tomorrow' },
      preConditions: ['READ_CALENDAR_TOKEN_VALID'],
      dependencies: [],
      status: 'pending',
      confidenceScore: 1.0,
      retryCount: 0,
      maxRetries: 2,
      timeoutMs: 15000,
      modelReasoningTrace: 'Z_1: Query calendar for 24h window; inspect for early appointments.',
    },
    {
      id: n2Id,
      title: 'Tasks & P0 Commitments',
      description: 'Query overdue items and highest priority focus milestones',
      tool: 'query_tasks',
      args: { filter: 'P0_OVERDUE' },
      preConditions: ['READ_TASKS_TOKEN_VALID'],
      dependencies: [],
      status: 'pending',
      confidenceScore: 1.0,
      retryCount: 0,
      maxRetries: 2,
      timeoutMs: 15000,
      modelReasoningTrace: 'Z_2: Identify primary milestone tasks requiring morning focus block.',
    },
    {
      id: n3Id,
      title: 'Weather Forecast',
      description: 'Query meteorological forecast for tomorrow morning commute route',
      tool: 'query_weather',
      args: { horizonHours: 24 },
      preConditions: ['READ_WEATHER_TOKEN_VALID'],
      dependencies: [],
      status: 'pending',
      confidenceScore: 0.95,
      retryCount: 0,
      maxRetries: 2,
      timeoutMs: 15000,
      modelReasoningTrace: 'Z_3: Fetch weather signals to model adverse travel conditions.',
    },
    {
      id: n4Id,
      title: 'Commute & Traffic Anomalies',
      description: 'Calculate real-time transit routes and delay anomalies to HQ',
      tool: 'query_commute',
      args: { destination: 'HQ Downtown' },
      preConditions: ['READ_COMMUTE_TOKEN_VALID'],
      dependencies: [],
      status: 'pending',
      confidenceScore: 0.95,
      retryCount: 0,
      maxRetries: 2,
      timeoutMs: 15000,
      modelReasoningTrace: 'Z_4: Evaluate drive vs rail transit times with adverse weather buffers.',
    },
    {
      id: n5Id,
      title: 'Messages Triage',
      description: 'Triage unread high-priority emails and direct chats',
      tool: 'query_messages',
      args: { lookbackHours: 12 },
      preConditions: ['READ_MESSAGES_TOKEN_VALID'],
      dependencies: [],
      status: 'pending',
      confidenceScore: 1.0,
      retryCount: 0,
      maxRetries: 2,
      timeoutMs: 15000,
      modelReasoningTrace: 'Z_5: Check for urgent stakeholder communications affecting tomorrow.',
    },

    // Phase 2: Cognitive Synthesis & Constraint Solving
    {
      id: n6Id,
      title: 'Cognitive Synthesis & Constraint Solving',
      description: 'Resolve schedule vs transit conflict, solve One Best Next Action, and synthesize Executive Dossier',
      tool: 'synthesize_morning_dossier',
      args: {
        calendarFrom: n1Id,
        tasksFrom: n2Id,
        weatherFrom: n3Id,
        commuteFrom: n4Id,
        messagesFrom: n5Id,
      },
      preConditions: ['ALL_PHASE_1_INPUTS_READY'],
      dependencies: [n1Id, n2Id, n3Id, n4Id, n5Id],
      status: 'pending',
      confidenceScore: 0.98,
      retryCount: 0,
      maxRetries: 2,
      timeoutMs: 30000,
      modelReasoningTrace: 'Z_6: Detected conflict: 08:30 Sync conflicts with 45m transit. One Best Next Action: Shift meeting to 09:00 to guarantee 90m deep work.',
    },

    // Phase 3 & 4: Policy Gating & Human-In-The-Loop Side Effects
    {
      id: n7Id,
      title: 'Reschedule Conflicting Meeting',
      description: 'Shift 08:30 Executive Sync to 09:00:00 to clear travel buffer',
      tool: 'reschedule_calendar_meeting',
      args: { meetingId: 'cal_01', newTime: '09:00:00' },
      preConditions: ['USER_CRYPTOGRAPHIC_PIN_VERIFIED'],
      dependencies: [n6Id],
      status: 'pending',
      isSensitive: true,
      sensitiveCategory: 'IRREVERSIBLE_MUTATION',
      confidenceScore: 1.0,
      retryCount: 0,
      maxRetries: 1,
      timeoutMs: 20000,
      modelReasoningTrace: 'Z_7: Proposing mutation to calendar; halts at decision gate until human confirms with PIN.',
    },
    {
      id: n8Id,
      title: 'Notify Stakeholder via Email',
      description: 'Dispatch update email to CTO regarding schedule shift',
      tool: 'send_email',
      args: {
        to: 'cto@enterprise.internal',
        subject: 'Executive Sync Shifted to 09:00 due to Transit Weather Buffer',
        body: 'Executive Sync has been shifted by 30 mins to 09:00 due to weather-induced transit delays.',
      },
      preConditions: ['RESCHEDULE_SUCCEEDED', 'USER_CRYPTOGRAPHIC_PIN_VERIFIED'],
      dependencies: [n7Id],
      status: 'pending',
      isSensitive: true,
      sensitiveCategory: 'OUTBOUND_COMMUNICATION',
      confidenceScore: 1.0,
      retryCount: 0,
      maxRetries: 1,
      timeoutMs: 20000,
      modelReasoningTrace: 'Z_8: Outbound communication requires verified cryptographic PIN.',
    },
  ];
}

export async function launchMorningDossierPipeline(
  intent: OperationalIntent,
  store: OperationsStore,
  orchestrator: OperationsOrchestrator
): Promise<OperationalPlanDAG> {
  const nodes = buildMorningDossierDAG(intent.intentId);
  const plan = store.createPlanDAG(
    intent.intentId,
    'Prepare Tomorrow Morning Pipeline',
    'Assemble executive dossier, solve transit conflict, and gate calendar side effects behind cryptographic PIN',
    nodes
  );

  // Run Phase 1 & 2 (Read-Only context gathering & cognitive synthesis)
  // When it reaches Node 7 (sensitive meeting reschedule), PALADIN halts execution
  // and requests human cryptographic PIN approval with 10m TTL.
  return await orchestrator.runPlan(plan.id);
}
