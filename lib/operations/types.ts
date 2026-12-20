/**
 * Personal Operations Centre (POC) - Core Domain Schemas & Contracts
 * Compliant with OWASP LLM01/LLM06 PALADIN Architecture, Local-First SQLite WAL,
 * Multi-Channel Ingress, and Durable Event Sourcing.
 */

export type OriginChannel = 'WHATSAPP' | 'DESKTOP' | 'MOBILE_WEB' | 'SYSTEM_CRON';

/**
 * Normalized Message Envelope for all inbound user and system intents.
 */
export type OperationalIntent = {
  intentId: string; // UUIDv7
  originChannel: OriginChannel;
  senderId: string; // E.164 phone or local session UUID
  rawInput: string;
  normalizedGoal: string;
  contextPointers: {
    calendarEventIds?: string[];
    taskIds?: string[];
    emailThreadIds?: string[];
    filePaths?: string[];
  };
  idempotencyKey: string;
  receivedAt: string; // ISO 8601 UTC
  isUntrusted?: boolean; // Tagged true if derived from external unvetted ingress (e.g. email/web)
};

export type DAGNodeStatus =
  | 'pending'
  | 'running'
  | 'succeeded'
  | 'compensated'
  | 'failed'
  | 'awaiting_approval'
  | 'expired_rejected';

export type SensitiveActionCategory =
  | 'FINANCIAL'
  | 'OUTBOUND_COMMUNICATION'
  | 'IRREVERSIBLE_MUTATION'
  | 'DESKTOP_TAKEOVER';

export type DAGNode = {
  id: string;
  title: string;
  description: string;
  tool: string;
  args: Record<string, unknown>;
  preConditions: string[];
  dependencies: string[];
  status: DAGNodeStatus;
  isSensitive?: boolean;
  sensitiveCategory?: SensitiveActionCategory;
  modelReasoningTrace?: string; // Z_t trace prior to actuation
  confidenceScore: number;
  retryCount: number;
  maxRetries: number;
  timeoutMs: number;
  output?: Record<string, unknown> | string;
  error?: string;
  proofArtifactIds?: string[];
  startedAt?: string;
  completedAt?: string;
};

export type OperationalPlanDAG = {
  id: string; // Mission / Plan ID
  intentId: string;
  title: string;
  objective: string;
  nodes: DAGNode[];
  status: 'pending' | 'running' | 'succeeded' | 'failed' | 'awaiting_approval' | 'cancelled';
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
};

export type ApprovalCardStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'LOCKED_OUT';

export type ApprovalCard = {
  approvalId: string;
  jobId: string;
  nodeId: string;
  actionCategory: SensitiveActionCategory;
  actionSummary: string;
  parameters: Record<string, unknown>;
  codeHash: string;
  salt: string;
  plainPin?: string; // Ephemeral, only presented in test or visual card
  createdAt: string;
  expiresAt: string; // 10m TTL
  attempts: number;
  maxAttempts: number;
  status: ApprovalCardStatus;
};

export type MemoryCategory =
  | 'people'
  | 'preferences'
  | 'routines'
  | 'projects'
  | 'commitments'
  | 'documents'
  | 'health'
  | 'subscriptions'
  | 'purchases'
  | 'problems';

export type MemoryItem = {
  id: string;
  category: MemoryCategory;
  key: string;
  value: string;
  citationLink: string; // [mem:<category>:<id>]
  confidence: number;
  source: string;
  createdAt: string;
  updatedAt: string;
  softDeleted?: boolean;
  humanOverride?: boolean;
};

export type EvidenceArtifactType =
  | 'DOM_SNAPSHOT'
  | 'OS_VIEWPORT_SCREENSHOT'
  | 'NETWORK_TRACE'
  | 'OUTPUT_FILE'
  | 'AUDIT_CHAIN';

export type EvidenceArtifact = {
  id: string;
  intentId?: string;
  jobId?: string;
  nodeId?: string;
  type: EvidenceArtifactType;
  filename: string;
  mimeType: string;
  content: string; // text or base64
  perceptualHash?: string;
  sha256Hash: string;
  metadata: Record<string, unknown>;
  createdAt: string;
};

export type AuditLogEntry = {
  id: string;
  timestamp: string;
  eventType: string;
  intentId?: string;
  jobId?: string;
  actor: string;
  details: Record<string, unknown>;
  prevHash: string;
  hash: string;
};

export type CircuitBreakerState = 'ACTIVE' | 'PAUSED' | 'REVOKED';

export type AutomationWorkflow = {
  id: string;
  name: string;
  description: string;
  triggerType: 'CRON' | 'EVENT';
  scheduleExpression?: string;
  eventTopic?: string;
  grantedCapabilityTokens: string[];
  maxSpendUsd: number;
  timeoutMs: number;
  circuitBreakerState: CircuitBreakerState;
  lastRunAt?: string;
  runCount: number;
};

export type DeviceLeaseScope = 'READ_ONLY' | 'ROUTINE_ONLY' | 'COMPUTER_CONTROL' | 'ADMIN';

export type DeviceSession = {
  id: string;
  deviceName: string;
  platform: string;
  originChannel: OriginChannel;
  pairedAt: string;
  lastSeenAt: string;
  leaseScope: DeviceLeaseScope;
  status: 'ACTIVE' | 'REVOKED';
  reverseTunnelActive: boolean;
};

export type ActiveTelemetry = {
  activeJobCount: number;
  totalJobs: number;
  pendingApprovalsCount: number;
  currentRunningTool?: string;
  activeProgressPct: number;
  consumedComputeBudgetUsd: number;
  panicActive: boolean;
};

export type UrgentCommitment = {
  id: string;
  title: string;
  deadline: string;
  priority: 'P0' | 'CRITICAL' | 'P1';
  source: 'CALENDAR' | 'TASKS' | 'EMAIL';
  actionableContext?: string;
};

export type OneBestNextAction = {
  id: string;
  title: string;
  rationale: string;
  estimatedMinutes: number;
  energyFit: 'HIGH' | 'MEDIUM' | 'LOW';
  dependenciesMet: boolean;
  sourceTaskOrCommitmentId?: string;
};

export type TodayOperationalSummary = {
  urgentCommitments: UrgentCommitment[];
  oneBestNextAction: OneBestNextAction;
  activeTelemetry: ActiveTelemetry;
  refreshedAt: string;
};

export type ActuationLease = {
  leaseId: string;
  jobId: string;
  nodeId: string;
  tool: string;
  idempotencyToken: string;
  argsHash: string;
  status: 'PENDING' | 'EXECUTING' | 'SUCCEEDED' | 'FAILED';
  issuedAt: string;
  receiptStatus?: 'SUCCEEDED' | 'FAILED';
  output?: string;
  error?: string;
};
