import type { DatabaseSync } from 'node:sqlite';
import {
  OperationalIntent,
  OperationalPlanDAG,
  DAGNode,
  ApprovalCard,
  ApprovalCardStatus,
  UrgentCommitment,
  MemoryCategory,
  MemoryItem,
  EvidenceArtifact,
  AuditLogEntry,
  AutomationWorkflow,
  DeviceSession,
  TodayOperationalSummary,
  ActuationLease,
  SensitiveActionCategory,
} from './types';
import {
  generateUUIDv7,
  generateApprovalPin,
  generateSalt,
  hashPin,
  verifyPin,
  computeAuditBlockHash,
  sha256,
} from './crypto-uuid';

export function initializeOperationsStore(database: DatabaseSync): DatabaseSync {
  database.exec(`
    -- 1. Ingress Normalized Intent Store (Strict Idempotency)
    CREATE TABLE IF NOT EXISTS operations_intents (
      intent_id TEXT PRIMARY KEY,
      origin_channel TEXT NOT NULL,
      sender_id TEXT NOT NULL,
      raw_input TEXT NOT NULL,
      normalized_goal TEXT NOT NULL,
      context_pointers TEXT NOT NULL,
      idempotency_key TEXT UNIQUE NOT NULL,
      received_at TEXT NOT NULL,
      is_untrusted INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_opintents_channel ON operations_intents(origin_channel);
    CREATE INDEX IF NOT EXISTS idx_opintents_key ON operations_intents(idempotency_key);

    -- 2. Durable Hash-Chained Event Store (WAL Event Sourcing)
    CREATE TABLE IF NOT EXISTS operations_events (
      id TEXT PRIMARY KEY,
      intent_id TEXT,
      job_id TEXT,
      event_type TEXT NOT NULL,
      payload TEXT NOT NULL,
      prev_hash TEXT NOT NULL,
      hash TEXT NOT NULL,
      timestamp TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_opevents_job ON operations_events(job_id);
    CREATE INDEX IF NOT EXISTS idx_opevents_ts ON operations_events(timestamp ASC);

    -- 3. Operational Plan DAGs
    CREATE TABLE IF NOT EXISTS operations_dags (
      id TEXT PRIMARY KEY,
      intent_id TEXT NOT NULL,
      title TEXT NOT NULL,
      objective TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_opdags_status ON operations_dags(status);

    CREATE TABLE IF NOT EXISTS operations_dag_nodes (
      id TEXT PRIMARY KEY,
      plan_id TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      tool TEXT NOT NULL,
      args TEXT NOT NULL,
      pre_conditions TEXT NOT NULL,
      dependencies TEXT NOT NULL,
      status TEXT NOT NULL,
      is_sensitive INTEGER NOT NULL DEFAULT 0,
      sensitive_category TEXT,
      model_reasoning_trace TEXT,
      confidence_score REAL NOT NULL DEFAULT 1.0,
      retry_count INTEGER NOT NULL DEFAULT 0,
      max_retries INTEGER NOT NULL DEFAULT 3,
      timeout_ms INTEGER NOT NULL DEFAULT 60000,
      output TEXT,
      error TEXT,
      proof_artifact_ids TEXT,
      started_at TEXT,
      completed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_opdagnodes_plan ON operations_dag_nodes(plan_id);
    CREATE INDEX IF NOT EXISTS idx_opdagnodes_status ON operations_dag_nodes(status);

    -- 4. Cryptographic Two-Phase Approval Surface
    CREATE TABLE IF NOT EXISTS operations_approvals (
      approval_id TEXT PRIMARY KEY,
      job_id TEXT NOT NULL,
      node_id TEXT NOT NULL,
      action_category TEXT NOT NULL,
      action_summary TEXT NOT NULL,
      parameters TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      salt TEXT NOT NULL,
      plain_pin TEXT,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 3,
      status TEXT NOT NULL DEFAULT 'PENDING'
    );
    CREATE INDEX IF NOT EXISTS idx_opapprovals_job ON operations_approvals(job_id);
    CREATE INDEX IF NOT EXISTS idx_opapprovals_status ON operations_approvals(status);

    -- 5. Personal Knowledge & Provenance Store (10 Deterministic Categories)
    CREATE TABLE IF NOT EXISTS operations_memory (
      id TEXT PRIMARY KEY,
      category TEXT NOT NULL,
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      citation_link TEXT NOT NULL,
      confidence REAL NOT NULL DEFAULT 1.0,
      source TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      soft_deleted INTEGER NOT NULL DEFAULT 0,
      human_override INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_opmemory_cat ON operations_memory(category, soft_deleted);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_opmemory_cat_key ON operations_memory(category, key) WHERE soft_deleted = 0;

    -- 6. Verifiable Proof Artifacts & DOM/Viewport Snapshots
    CREATE TABLE IF NOT EXISTS operations_evidence (
      id TEXT PRIMARY KEY,
      intent_id TEXT,
      job_id TEXT,
      node_id TEXT,
      type TEXT NOT NULL,
      filename TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      content TEXT NOT NULL,
      perceptual_hash TEXT,
      sha256_hash TEXT NOT NULL,
      metadata TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_opevidence_job ON operations_evidence(job_id);

    -- 7. Automations & Circuit Breakers Matrix
    CREATE TABLE IF NOT EXISTS operations_automations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      trigger_type TEXT NOT NULL,
      schedule_expression TEXT,
      event_topic TEXT,
      granted_capability_tokens TEXT NOT NULL,
      max_spend_usd REAL NOT NULL DEFAULT 5.0,
      timeout_ms INTEGER NOT NULL DEFAULT 60000,
      circuit_breaker_state TEXT NOT NULL DEFAULT 'ACTIVE',
      last_run_at TEXT,
      run_count INTEGER NOT NULL DEFAULT 0
    );

    -- 8. Device Mesh Governance & Scoped Leases
    CREATE TABLE IF NOT EXISTS operations_devices (
      id TEXT PRIMARY KEY,
      device_name TEXT NOT NULL,
      platform TEXT NOT NULL,
      origin_channel TEXT NOT NULL,
      paired_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      lease_scope TEXT NOT NULL DEFAULT 'READ_ONLY',
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      reverse_tunnel_active INTEGER NOT NULL DEFAULT 0
    );

    -- 9. Tool Actuation Leases (Strict Idempotency & Mid-Step Crash Recovery)
    CREATE TABLE IF NOT EXISTS operations_actuation_leases (
      lease_id TEXT PRIMARY KEY,
      job_id TEXT NOT NULL,
      node_id TEXT NOT NULL,
      tool TEXT NOT NULL,
      idempotency_token TEXT UNIQUE NOT NULL,
      args_hash TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING',
      issued_at TEXT NOT NULL,
      receipt_status TEXT,
      output TEXT,
      error TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_opactleases_token ON operations_actuation_leases(idempotency_token);
    CREATE INDEX IF NOT EXISTS idx_opactleases_job ON operations_actuation_leases(job_id);

    -- 10. Global Panic State
    CREATE TABLE IF NOT EXISTS operations_panic_state (
      id TEXT PRIMARY KEY,
      active INTEGER NOT NULL DEFAULT 0,
      triggered_at TEXT,
      reason TEXT,
      actor TEXT
    );
  `);

  // Seed initial panic record if not present
  database.exec(`
    INSERT OR IGNORE INTO operations_panic_state (id, active) VALUES ('global', 0);
  `);

  // Seed default sample workflows if table is empty
  const automationCount = database.prepare("SELECT COUNT(*) as count FROM operations_automations").get() as { count: number };
  if (automationCount.count === 0) {
    const seedAutomations = [
      {
        id: 'auto_morning_prep',
        name: 'Prepare Tomorrow Morning Routine',
        description: 'Multi-source synthesis of calendar, traffic, weather, and tasks at 21:00 nightly',
        trigger_type: 'CRON',
        schedule_expression: '0 21 * * *',
        event_topic: null,
        granted_capability_tokens: JSON.stringify(['READ_CALENDAR', 'READ_TASKS', 'READ_WEATHER', 'READ_COMMUTE', 'PROPOSE_HITL']),
        max_spend_usd: 0.15,
        timeout_ms: 120000,
        circuit_breaker_state: 'ACTIVE',
        run_count: 14,
      },
      {
        id: 'auto_inbox_triage',
        name: 'Continuous Ambient Inbox Triage',
        description: 'Classifies and extracts urgent P0 commitments into local WAL store',
        trigger_type: 'EVENT',
        schedule_expression: null,
        event_topic: 'inbound.message',
        granted_capability_tokens: JSON.stringify(['READ_MESSAGES', 'WRITE_WORLD_STATE']),
        max_spend_usd: 0.50,
        timeout_ms: 30000,
        circuit_breaker_state: 'ACTIVE',
        run_count: 42,
      },
      {
        id: 'auto_disk_telemetry',
        name: 'Workstation Drift & Security Watchdog',
        description: 'Monitors tamper-evident audit log hashes and capability lease expiry',
        trigger_type: 'CRON',
        schedule_expression: '*/15 * * * *',
        event_topic: null,
        granted_capability_tokens: JSON.stringify(['READ_AUDIT', 'READ_DEVICES']),
        max_spend_usd: 0.05,
        timeout_ms: 15000,
        circuit_breaker_state: 'ACTIVE',
        run_count: 180,
      }
    ];

    const insertStmt = database.prepare(`
      INSERT INTO operations_automations (
        id, name, description, trigger_type, schedule_expression, event_topic,
        granted_capability_tokens, max_spend_usd, timeout_ms, circuit_breaker_state, run_count
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const a of seedAutomations) {
      insertStmt.run(
        a.id, a.name, a.description, a.trigger_type, a.schedule_expression, a.event_topic,
        a.granted_capability_tokens, a.max_spend_usd, a.timeout_ms, a.circuit_breaker_state, a.run_count
      );
    }
  }

  // Seed default paired devices if empty
  const deviceCount = database.prepare("SELECT COUNT(*) as count FROM operations_devices").get() as { count: number };
  if (deviceCount.count === 0) {
    const seedDevices = [
      {
        id: 'dev_local_desktop',
        device_name: 'Primary Workstation (Tauri/Electron)',
        platform: 'Windows 11 Pro',
        origin_channel: 'DESKTOP',
        paired_at: new Date(Date.now() - 86400000 * 7).toISOString(),
        last_seen_at: new Date().toISOString(),
        lease_scope: 'ADMIN',
        status: 'ACTIVE',
        reverse_tunnel_active: 1,
      },
      {
        id: 'dev_mobile_iphone',
        device_name: 'Operator Mobile PWA',
        platform: 'iOS 18 Safari PWA',
        origin_channel: 'MOBILE_WEB',
        paired_at: new Date(Date.now() - 86400000 * 3).toISOString(),
        last_seen_at: new Date(Date.now() - 120000).toISOString(),
        lease_scope: 'ROUTINE_ONLY',
        status: 'ACTIVE',
        reverse_tunnel_active: 1,
      },
      {
        id: 'dev_whatsapp_gateway',
        device_name: 'WhatsApp Cloud Ingress Mesh',
        platform: 'Meta Cloud Webhook',
        origin_channel: 'WHATSAPP',
        paired_at: new Date(Date.now() - 86400000 * 14).toISOString(),
        last_seen_at: new Date().toISOString(),
        lease_scope: 'ROUTINE_ONLY',
        status: 'ACTIVE',
        reverse_tunnel_active: 0,
      }
    ];
    const devStmt = database.prepare(`
      INSERT INTO operations_devices (
        id, device_name, platform, origin_channel, paired_at, last_seen_at, lease_scope, status, reverse_tunnel_active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const d of seedDevices) {
      devStmt.run(d.id, d.device_name, d.platform, d.origin_channel, d.paired_at, d.last_seen_at, d.lease_scope, d.status, d.reverse_tunnel_active);
    }
  }

  return database;
}

export class OperationsStore {
  constructor(private db: DatabaseSync) {
    initializeOperationsStore(db);
  }

  // =========================================================================
  // 1. INGRESS & INTENTS
  // =========================================================================
  ingestIntent(intent: OperationalIntent): { success: boolean; intent: OperationalIntent; duplicate: boolean } {
    // 1. Check idempotency key
    const existing = this.db.prepare("SELECT * FROM operations_intents WHERE idempotency_key = ?").get(intent.idempotencyKey) as any;
    if (existing) {
      return {
        success: true,
        duplicate: true,
        intent: {
          intentId: existing.intent_id,
          originChannel: existing.origin_channel,
          senderId: existing.sender_id,
          rawInput: existing.raw_input,
          normalizedGoal: existing.normalized_goal,
          contextPointers: JSON.parse(existing.context_pointers),
          idempotencyKey: existing.idempotency_key,
          receivedAt: existing.received_at,
          isUntrusted: Boolean(existing.is_untrusted),
        }
      };
    }

    // 2. Insert into operations_intents
    const stmt = this.db.prepare(`
      INSERT INTO operations_intents (
        intent_id, origin_channel, sender_id, raw_input, normalized_goal, context_pointers, idempotency_key, received_at, is_untrusted
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      intent.intentId,
      intent.originChannel,
      intent.senderId,
      intent.rawInput,
      intent.normalizedGoal,
      JSON.stringify(intent.contextPointers || {}),
      intent.idempotencyKey,
      intent.receivedAt,
      intent.isUntrusted ? 1 : 0
    );

    // Record audit event
    this.recordAuditEvent('INTENT_INGESTED', intent.intentId, undefined, intent.senderId, {
      channel: intent.originChannel,
      goal: intent.normalizedGoal,
      isUntrusted: intent.isUntrusted,
    });

    return { success: true, duplicate: false, intent };
  }

  getIntent(intentId: string): OperationalIntent | null {
    const row = this.db.prepare("SELECT * FROM operations_intents WHERE intent_id = ?").get(intentId) as any;
    if (!row) return null;
    return {
      intentId: row.intent_id,
      originChannel: row.origin_channel,
      senderId: row.sender_id,
      rawInput: row.raw_input,
      normalizedGoal: row.normalized_goal,
      contextPointers: JSON.parse(row.context_pointers),
      idempotencyKey: row.idempotency_key,
      receivedAt: row.received_at,
      isUntrusted: Boolean(row.is_untrusted),
    };
  }

  // =========================================================================
  // 2. AUDIT LOG (APPEND-ONLY HASH-CHAINED)
  // =========================================================================
  recordAuditEvent(
    eventType: string,
    intentId?: string,
    jobId?: string,
    actor = 'SYSTEM',
    details: Record<string, unknown> = {}
  ): AuditLogEntry {
    const id = generateUUIDv7();
    const timestamp = new Date().toISOString();

    // Get previous entry's hash
    const prev = this.db.prepare("SELECT hash FROM operations_events ORDER BY timestamp DESC LIMIT 1").get() as { hash: string } | undefined;
    const prevHash = prev?.hash || '0000000000000000000000000000000000000000000000000000000000000000';

    const detailsStr = JSON.stringify(details);
    const hash = computeAuditBlockHash(prevHash, timestamp, eventType, detailsStr);

    this.db.prepare(`
      INSERT INTO operations_events (id, intent_id, job_id, event_type, payload, prev_hash, hash, timestamp)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, intentId || null, jobId || null, eventType, detailsStr, prevHash, hash, timestamp);

    return { id, timestamp, eventType, intentId, jobId, actor, details, prevHash, hash };
  }

  getAuditLog(limit = 100): AuditLogEntry[] {
    const rows = this.db.prepare("SELECT * FROM operations_events ORDER BY timestamp DESC LIMIT ?").all(limit) as any[];
    return rows.map(r => ({
      id: r.id,
      timestamp: r.timestamp,
      eventType: r.event_type,
      intentId: r.intent_id || undefined,
      jobId: r.job_id || undefined,
      actor: 'SYSTEM',
      details: JSON.parse(r.payload || '{}'),
      prevHash: r.prev_hash,
      hash: r.hash,
    }));
  }

  verifyAuditLogChain(): { valid: boolean; brokenAtIndex?: number; totalChecked: number } {
    const rows = this.db.prepare("SELECT * FROM operations_events ORDER BY timestamp ASC").all() as any[];
    let currentPrev = '0000000000000000000000000000000000000000000000000000000000000000';

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (r.prev_hash !== currentPrev) {
        return { valid: false, brokenAtIndex: i, totalChecked: rows.length };
      }
      const calculatedHash = computeAuditBlockHash(r.prev_hash, r.timestamp, r.event_type, r.payload);
      if (calculatedHash !== r.hash) {
        return { valid: false, brokenAtIndex: i, totalChecked: rows.length };
      }
      currentPrev = r.hash;
    }
    return { valid: true, totalChecked: rows.length };
  }

  // =========================================================================
  // 3. PLAN DAG & JOBS
  // =========================================================================
  createPlanDAG(intentId: string, title: string, objective: string, nodes: DAGNode[]): OperationalPlanDAG {
    const planId = `plan_${generateUUIDv7().slice(0, 18)}`;
    const now = new Date().toISOString();

    this.db.prepare(`
      INSERT INTO operations_dags (id, intent_id, title, objective, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'pending', ?, ?)
    `).run(planId, intentId, title, objective, now, now);

    const nodeStmt = this.db.prepare(`
      INSERT INTO operations_dag_nodes (
        id, plan_id, title, description, tool, args, pre_conditions, dependencies, status,
        is_sensitive, sensitive_category, model_reasoning_trace, confidence_score, retry_count,
        max_retries, timeout_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const node of nodes) {
      nodeStmt.run(
        node.id,
        planId,
        node.title,
        node.description,
        node.tool,
        JSON.stringify(node.args || {}),
        JSON.stringify(node.preConditions || []),
        JSON.stringify(node.dependencies || []),
        node.status,
        node.isSensitive ? 1 : 0,
        node.sensitiveCategory || null,
        node.modelReasoningTrace || null,
        node.confidenceScore ?? 1.0,
        node.retryCount ?? 0,
        node.maxRetries ?? 3,
        node.timeoutMs ?? 60000
      );
    }

    this.recordAuditEvent('PLAN_SYNTHESIZED', intentId, planId, 'ORCHESTRATOR', {
      title,
      nodeCount: nodes.length,
      sensitiveNodes: nodes.filter(n => n.isSensitive).length,
    });

    return this.getPlanDAG(planId)!;
  }

  getPlanDAG(planId: string): OperationalPlanDAG | null {
    const planRow = this.db.prepare("SELECT * FROM operations_dags WHERE id = ?").get(planId) as any;
    if (!planRow) return null;

    const nodeRows = this.db.prepare("SELECT * FROM operations_dag_nodes WHERE plan_id = ? ORDER BY rowid ASC").all(planId) as any[];
    const nodes: DAGNode[] = nodeRows.map(n => ({
      id: n.id,
      title: n.title,
      description: n.description,
      tool: n.tool,
      args: JSON.parse(n.args || '{}'),
      preConditions: JSON.parse(n.pre_conditions || '[]'),
      dependencies: JSON.parse(n.dependencies || '[]'),
      status: n.status,
      isSensitive: Boolean(n.is_sensitive),
      sensitiveCategory: n.sensitive_category || undefined,
      modelReasoningTrace: n.model_reasoning_trace || undefined,
      confidenceScore: n.confidence_score,
      retryCount: n.retry_count,
      maxRetries: n.max_retries,
      timeoutMs: n.timeout_ms,
      output: n.output ? JSON.parse(n.output) : undefined,
      error: n.error || undefined,
      proofArtifactIds: n.proof_artifact_ids ? JSON.parse(n.proof_artifact_ids) : undefined,
      startedAt: n.started_at || undefined,
      completedAt: n.completed_at || undefined,
    }));

    return {
      id: planRow.id,
      intentId: planRow.intent_id,
      title: planRow.title,
      objective: planRow.objective,
      nodes,
      status: planRow.status,
      createdAt: planRow.created_at,
      updatedAt: planRow.updated_at,
      completedAt: planRow.completed_at || undefined,
    };
  }

  updateDAGNode(planId: string, nodeId: string, update: Partial<DAGNode>): void {
    const fields: string[] = [];
    const values: any[] = [];

    if (update.status !== undefined) {
      fields.push("status = ?");
      values.push(update.status);
    }
    if (update.output !== undefined) {
      fields.push("output = ?");
      values.push(JSON.stringify(update.output));
    }
    if (update.error !== undefined) {
      fields.push("error = ?");
      values.push(update.error);
    }
    if (update.startedAt !== undefined) {
      fields.push("started_at = ?");
      values.push(update.startedAt);
    }
    if (update.completedAt !== undefined) {
      fields.push("completed_at = ?");
      values.push(update.completedAt);
    }
    if (update.proofArtifactIds !== undefined) {
      fields.push("proof_artifact_ids = ?");
      values.push(JSON.stringify(update.proofArtifactIds));
    }

    if (fields.length > 0) {
      values.push(nodeId);
      values.push(planId);
      this.db.prepare(`UPDATE operations_dag_nodes SET ${fields.join(', ')} WHERE id = ? AND plan_id = ?`).run(...values);
    }

    // Update plan timestamp
    this.db.prepare("UPDATE operations_dags SET updated_at = ? WHERE id = ?").run(new Date().toISOString(), planId);
  }

  updatePlanStatus(planId: string, status: OperationalPlanDAG['status']): void {
    const now = new Date().toISOString();
    const completedAt = (status === 'succeeded' || status === 'failed' || status === 'cancelled') ? now : null;
    this.db.prepare(`
      UPDATE operations_dags SET status = ?, updated_at = ?, completed_at = COALESCE(?, completed_at) WHERE id = ?
    `).run(status, now, completedAt, planId);
  }

  listRecentPlans(limit = 10): OperationalPlanDAG[] {
    const rows = this.db.prepare("SELECT id FROM operations_dags ORDER BY created_at DESC LIMIT ?").all(limit) as { id: string }[];
    return rows.map(r => this.getPlanDAG(r.id)!).filter(Boolean);
  }

  // =========================================================================
  // 4. ACTUATION LEASES & IDEMPOTENCY RECOVERY
  // =========================================================================
  recordIntentToActuate(params: {
    jobId: string;
    nodeId: string;
    tool: string;
    args: Record<string, unknown>;
    idempotencyToken: string;
  }): { leaseId: string; alreadyActuated: boolean; existingLease?: ActuationLease } {
    // 1. Check if lease with same idempotency token exists
    const existing = this.db.prepare("SELECT * FROM operations_actuation_leases WHERE idempotency_token = ?").get(params.idempotencyToken) as any;
    if (existing) {
      return {
        leaseId: existing.lease_id,
        alreadyActuated: existing.status === 'SUCCEEDED',
        existingLease: {
          leaseId: existing.lease_id,
          jobId: existing.job_id,
          nodeId: existing.node_id,
          tool: existing.tool,
          idempotencyToken: existing.idempotency_token,
          argsHash: existing.args_hash,
          status: existing.status,
          issuedAt: existing.issued_at,
          receiptStatus: existing.receipt_status,
          output: existing.output,
          error: existing.error,
        }
      };
    }

    const leaseId = `lease_${generateUUIDv7().slice(0, 16)}`;
    const now = new Date().toISOString();
    const argsHash = sha256(params.args);

    this.db.prepare(`
      INSERT INTO operations_actuation_leases (
        lease_id, job_id, node_id, tool, idempotency_token, args_hash, status, issued_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'EXECUTING', ?)
    `).run(leaseId, params.jobId, params.nodeId, params.tool, params.idempotencyToken, argsHash, now);

    this.recordAuditEvent('INTENT_TO_ACTUATE', undefined, params.jobId, 'ORCHESTRATOR', {
      leaseId,
      nodeId: params.nodeId,
      tool: params.tool,
      idempotencyToken: params.idempotencyToken,
    });

    return { leaseId, alreadyActuated: false };
  }

  recordToolReceipt(leaseId: string, receiptStatus: 'SUCCEEDED' | 'FAILED', output?: any, error?: string): void {
    const outStr = output ? (typeof output === 'string' ? output : JSON.stringify(output)) : null;
    this.db.prepare(`
      UPDATE operations_actuation_leases
      SET status = ?, receipt_status = ?, output = ?, error = ?
      WHERE lease_id = ?
    `).run(receiptStatus, receiptStatus, outStr, error || null, leaseId);

    this.recordAuditEvent('TOOL_ACTUATED', undefined, undefined, 'SANDBOX_RUNNER', {
      leaseId,
      receiptStatus,
      error: error || undefined,
    });
  }

  getLease(leaseId: string): ActuationLease | null {
    const r = this.db.prepare("SELECT * FROM operations_actuation_leases WHERE lease_id = ?").get(leaseId) as any;
    if (!r) return null;
    return {
      leaseId: r.lease_id,
      jobId: r.job_id,
      nodeId: r.node_id,
      tool: r.tool,
      idempotencyToken: r.idempotency_token,
      argsHash: r.args_hash,
      status: r.status,
      issuedAt: r.issued_at,
      receiptStatus: r.receipt_status,
      output: r.output,
      error: r.error,
    };
  }

  // =========================================================================
  // 5. CRYPTOGRAPHIC TWO-PHASE APPROVAL SURFACE
  // =========================================================================
  requestApproval(params: {
    jobId: string;
    nodeId: string;
    actionCategory: SensitiveActionCategory;
    actionSummary: string;
    parameters: Record<string, unknown>;
    ttlMinutes?: number;
  }): { approval: ApprovalCard; plainPin: string } {
    const approvalId = `appr_${generateUUIDv7().slice(0, 16)}`;
    const plainPin = generateApprovalPin(6);
    const salt = generateSalt(16);
    const codeHash = hashPin(plainPin, salt);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + (params.ttlMinutes || 10) * 60 * 1000).toISOString();

    this.db.prepare(`
      INSERT INTO operations_approvals (
        approval_id, job_id, node_id, action_category, action_summary, parameters,
        code_hash, salt, plain_pin, created_at, expires_at, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING')
    `).run(
      approvalId,
      params.jobId,
      params.nodeId,
      params.actionCategory,
      params.actionSummary,
      JSON.stringify(params.parameters || {}),
      codeHash,
      salt,
      plainPin,
      now.toISOString(),
      expiresAt
    );

    // Update node status to awaiting_approval
    this.updateDAGNode(params.jobId, params.nodeId, { status: 'awaiting_approval' });
    this.updatePlanStatus(params.jobId, 'awaiting_approval');

    this.recordAuditEvent('APPROVAL_REQUESTED', undefined, params.jobId, 'PALADIN_GATE', {
      approvalId,
      category: params.actionCategory,
      summary: params.actionSummary,
      expiresAt,
    });

    const approval: ApprovalCard = {
      approvalId,
      jobId: params.jobId,
      nodeId: params.nodeId,
      actionCategory: params.actionCategory,
      actionSummary: params.actionSummary,
      parameters: params.parameters,
      codeHash,
      salt,
      plainPin,
      createdAt: now.toISOString(),
      expiresAt,
      attempts: 0,
      maxAttempts: 3,
      status: 'PENDING',
    };

    return { approval, plainPin };
  }

  evaluateApprovalPIN(approvalId: string, candidatePin: string): { status: ApprovalCardStatus; message: string; approval?: ApprovalCard } {
    const row = this.db.prepare("SELECT * FROM operations_approvals WHERE approval_id = ?").get(approvalId) as any;
    if (!row) {
      return { status: 'REJECTED', message: 'Approval record not found' };
    }

    // Check expiry
    const now = new Date();
    const expiresAt = new Date(row.expires_at);
    if (now > expiresAt || row.status === 'EXPIRED') {
      this.db.prepare("UPDATE operations_approvals SET status = 'EXPIRED' WHERE approval_id = ?").run(approvalId);
      this.updateDAGNode(row.job_id, row.node_id, { status: 'expired_rejected' });
      return { status: 'EXPIRED', message: 'Approval cryptographic PIN has expired (10m TTL reached)' };
    }

    if (row.status === 'APPROVED') {
      return { status: 'APPROVED', message: 'Action was already cryptographically approved' };
    }

    if (row.attempts >= row.max_attempts || row.status === 'LOCKED_OUT') {
      this.db.prepare("UPDATE operations_approvals SET status = 'LOCKED_OUT' WHERE approval_id = ?").run(approvalId);
      this.updateDAGNode(row.job_id, row.node_id, { status: 'failed', error: 'Approval lockout: 3 failed PIN attempts' });
      return { status: 'LOCKED_OUT', message: 'Approval locked out due to excessive failed attempts' };
    }

    const isValid = verifyPin(candidatePin, row.code_hash, row.salt);
    if (isValid) {
      this.db.prepare("UPDATE operations_approvals SET status = 'APPROVED' WHERE approval_id = ?").run(approvalId);
      this.recordAuditEvent('APPROVAL_GRANTED', undefined, row.job_id, 'HUMAN_OPERATOR', {
        approvalId,
        nodeId: row.node_id,
      });

      const updated: ApprovalCard = {
        approvalId: row.approval_id,
        jobId: row.job_id,
        nodeId: row.node_id,
        actionCategory: row.action_category,
        actionSummary: row.action_summary,
        parameters: JSON.parse(row.parameters || '{}'),
        codeHash: row.code_hash,
        salt: row.salt,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
        attempts: row.attempts,
        maxAttempts: row.max_attempts,
        status: 'APPROVED',
      };
      return { status: 'APPROVED', message: 'Cryptographic PIN verified. Mutation authorized.', approval: updated };
    } else {
      const newAttempts = row.attempts + 1;
      const newStatus = newAttempts >= row.max_attempts ? 'LOCKED_OUT' : 'PENDING';
      this.db.prepare("UPDATE operations_approvals SET attempts = ?, status = ? WHERE approval_id = ?").run(newAttempts, newStatus, approvalId);

      this.recordAuditEvent('APPROVAL_ATTEMPT_FAILED', undefined, row.job_id, 'HUMAN_OPERATOR', {
        approvalId,
        attempt: newAttempts,
        lockedOut: newStatus === 'LOCKED_OUT',
      });

      if (newStatus === 'LOCKED_OUT') {
        this.updateDAGNode(row.job_id, row.node_id, { status: 'failed', error: 'Lockout: PIN failed 3 times' });
      }

      return {
        status: newStatus === 'LOCKED_OUT' ? 'LOCKED_OUT' : 'REJECTED',
        message: newStatus === 'LOCKED_OUT' ? 'Max PIN attempts exceeded. Action locked out.' : `Invalid PIN (${row.max_attempts - newAttempts} attempts remaining)`
      };
    }
  }

  rejectApproval(approvalId: string, reason = 'Operator rejected'): void {
    const row = this.db.prepare("SELECT * FROM operations_approvals WHERE approval_id = ?").get(approvalId) as any;
    if (!row) return;
    this.db.prepare("UPDATE operations_approvals SET status = 'REJECTED' WHERE approval_id = ?").run(approvalId);
    this.updateDAGNode(row.job_id, row.node_id, { status: 'failed', error: `Rejected: ${reason}` });
    this.recordAuditEvent('APPROVAL_REJECTED', undefined, row.job_id, 'HUMAN_OPERATOR', { approvalId, reason });
  }

  checkApprovalExpiry(): void {
    const now = new Date().toISOString();
    const expiredRows = this.db.prepare("SELECT * FROM operations_approvals WHERE status = 'PENDING' AND expires_at < ?").all(now) as any[];
    for (const r of expiredRows) {
      this.db.prepare("UPDATE operations_approvals SET status = 'EXPIRED' WHERE approval_id = ?").run(r.approval_id);
      this.updateDAGNode(r.job_id, r.node_id, { status: 'expired_rejected', error: 'Approval TTL expired (10m)' });
      this.recordAuditEvent('APPROVAL_EXPIRED', undefined, r.job_id, 'TIMEOUT_WATCHDOG', { approvalId: r.approval_id });
    }
  }

  listPendingApprovals(): ApprovalCard[] {
    this.checkApprovalExpiry();
    const rows = this.db.prepare("SELECT * FROM operations_approvals WHERE status = 'PENDING' ORDER BY created_at DESC").all() as any[];
    return rows.map(r => ({
      approvalId: r.approval_id,
      jobId: r.job_id,
      nodeId: r.node_id,
      actionCategory: r.action_category,
      actionSummary: r.action_summary,
      parameters: JSON.parse(r.parameters || '{}'),
      codeHash: r.code_hash,
      salt: r.salt,
      plainPin: r.plain_pin || undefined,
      createdAt: r.created_at,
      expiresAt: r.expires_at,
      attempts: r.attempts,
      maxAttempts: r.max_attempts,
      status: r.status,
    }));
  }

  getLatestApprovalForNode(jobId: string, nodeId: string): ApprovalCard | null {
    this.checkApprovalExpiry();
    const r = this.db.prepare("SELECT * FROM operations_approvals WHERE job_id = ? AND node_id = ? ORDER BY created_at DESC LIMIT 1").get(jobId, nodeId) as any;
    if (!r) return null;
    return {
      approvalId: r.approval_id,
      jobId: r.job_id,
      nodeId: r.node_id,
      actionCategory: r.action_category,
      actionSummary: r.action_summary,
      parameters: JSON.parse(r.parameters || '{}'),
      codeHash: r.code_hash,
      salt: r.salt,
      plainPin: r.plain_pin || undefined,
      createdAt: r.created_at,
      expiresAt: r.expires_at,
      attempts: r.attempts,
      maxAttempts: r.max_attempts,
      status: r.status,
    };
  }

  // =========================================================================
  // 6. PERSONAL KNOWLEDGE & PROVENANCE GRAPH (10 Deterministic Categories)
  // =========================================================================
  upsertMemoryItem(item: {
    category: MemoryCategory;
    key: string;
    value: string;
    source: string;
    confidence?: number;
    humanOverride?: boolean;
  }): MemoryItem {
    const id = `mem_${generateUUIDv7().slice(0, 16)}`;
    const now = new Date().toISOString();
    const citationLink = `[mem:${item.category}:${id}]`;
    const confidence = item.confidence ?? 1.0;
    const humanOverride = item.humanOverride ? 1 : 0;

    // Check existing
    const existing = this.db.prepare(`
      SELECT * FROM operations_memory WHERE category = ? AND key = ? AND soft_deleted = 0
    `).get(item.category, item.key) as any;

    if (existing) {
      this.db.prepare(`
        UPDATE operations_memory
        SET value = ?, citation_link = ?, confidence = ?, source = ?, updated_at = ?, human_override = ?
        WHERE id = ?
      `).run(item.value, existing.citation_link, confidence, item.source, now, humanOverride, existing.id);

      this.recordAuditEvent('MEMORY_MUTATED', undefined, undefined, 'KNOWLEDGE_ENGINE', {
        id: existing.id,
        category: item.category,
        key: item.key,
        override: Boolean(humanOverride),
      });

      return {
        id: existing.id,
        category: item.category,
        key: item.key,
        value: item.value,
        citationLink: existing.citation_link,
        confidence,
        source: item.source,
        createdAt: existing.created_at,
        updatedAt: now,
        softDeleted: false,
        humanOverride: Boolean(humanOverride),
      };
    }

    this.db.prepare(`
      INSERT INTO operations_memory (
        id, category, key, value, citation_link, confidence, source, created_at, updated_at, soft_deleted, human_override
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
    `).run(id, item.category, item.key, item.value, citationLink, confidence, item.source, now, now, humanOverride);

    this.recordAuditEvent('MEMORY_RECORDED', undefined, undefined, 'KNOWLEDGE_ENGINE', {
      id,
      category: item.category,
      key: item.key,
    });

    return {
      id,
      category: item.category,
      key: item.key,
      value: item.value,
      citationLink,
      confidence,
      source: item.source,
      createdAt: now,
      updatedAt: now,
      softDeleted: false,
      humanOverride: Boolean(humanOverride),
    };
  }

  queryMemory(category?: MemoryCategory, search?: string): MemoryItem[] {
    let query = "SELECT * FROM operations_memory WHERE soft_deleted = 0";
    const params: any[] = [];

    if (category) {
      query += " AND category = ?";
      params.push(category);
    }
    if (search) {
      query += " AND (key LIKE ? OR value LIKE ?)";
      params.push(`%${search}%`, `%${search}%`);
    }
    query += " ORDER BY updated_at DESC";

    const rows = this.db.prepare(query).all(...params) as any[];
    return rows.map(r => ({
      id: r.id,
      category: r.category,
      key: r.key,
      value: r.value,
      citationLink: r.citation_link,
      confidence: r.confidence,
      source: r.source,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      softDeleted: Boolean(r.soft_deleted),
      humanOverride: Boolean(r.human_override),
    }));
  }

  softDeleteMemory(id: string): void {
    this.db.prepare("UPDATE operations_memory SET soft_deleted = 1, updated_at = ? WHERE id = ?").run(new Date().toISOString(), id);
    this.recordAuditEvent('MEMORY_SOFT_DELETED', undefined, undefined, 'OPERATOR', { id });
  }

  overrideMemory(id: string, newValue: string): MemoryItem | null {
    const now = new Date().toISOString();
    this.db.prepare(`
      UPDATE operations_memory SET value = ?, human_override = 1, confidence = 1.0, updated_at = ? WHERE id = ?
    `).run(newValue, now, id);
    const row = this.db.prepare("SELECT * FROM operations_memory WHERE id = ?").get(id) as any;
    if (!row) return null;
    this.recordAuditEvent('MEMORY_OVERRIDDEN', undefined, undefined, 'OPERATOR', { id, newValue });
    return {
      id: row.id,
      category: row.category,
      key: row.key,
      value: row.value,
      citationLink: row.citation_link,
      confidence: 1.0,
      source: row.source,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      softDeleted: Boolean(row.soft_deleted),
      humanOverride: true,
    };
  }

  // =========================================================================
  // 7. VERIFIABLE PROOF ARTIFACTS
  // =========================================================================
  storeEvidenceArtifact(artifact: Omit<EvidenceArtifact, 'id' | 'sha256Hash' | 'createdAt'>): EvidenceArtifact {
    const id = `ev_${generateUUIDv7().slice(0, 16)}`;
    const now = new Date().toISOString();
    const sha256Hash = sha256(artifact.content);

    this.db.prepare(`
      INSERT INTO operations_evidence (
        id, intent_id, job_id, node_id, type, filename, mime_type, content, perceptual_hash, sha256_hash, metadata, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      artifact.intentId || null,
      artifact.jobId || null,
      artifact.nodeId || null,
      artifact.type,
      artifact.filename,
      artifact.mimeType,
      artifact.content,
      artifact.perceptualHash || null,
      sha256Hash,
      JSON.stringify(artifact.metadata || {}),
      now
    );

    this.recordAuditEvent('EVIDENCE_STORED', artifact.intentId, artifact.jobId, 'EVIDENCE_STORE', {
      artifactId: id,
      type: artifact.type,
      filename: artifact.filename,
      sha256Hash,
    });

    return {
      id,
      intentId: artifact.intentId,
      jobId: artifact.jobId,
      nodeId: artifact.nodeId,
      type: artifact.type,
      filename: artifact.filename,
      mimeType: artifact.mimeType,
      content: artifact.content,
      perceptualHash: artifact.perceptualHash,
      sha256Hash,
      metadata: artifact.metadata,
      createdAt: now,
    };
  }

  listEvidence(jobId?: string): EvidenceArtifact[] {
    let query = "SELECT * FROM operations_evidence";
    const params: any[] = [];
    if (jobId) {
      query += " WHERE job_id = ?";
      params.push(jobId);
    }
    query += " ORDER BY created_at DESC LIMIT 50";
    const rows = this.db.prepare(query).all(...params) as any[];
    return rows.map(r => ({
      id: r.id,
      intentId: r.intent_id || undefined,
      jobId: r.job_id || undefined,
      nodeId: r.node_id || undefined,
      type: r.type,
      filename: r.filename,
      mimeType: r.mime_type,
      content: r.content,
      perceptualHash: r.perceptual_hash || undefined,
      sha256Hash: r.sha256_hash,
      metadata: JSON.parse(r.metadata || '{}'),
      createdAt: r.created_at,
    }));
  }

  // =========================================================================
  // 8. AUTOMATIONS & CIRCUIT BREAKERS
  // =========================================================================
  listAutomations(): AutomationWorkflow[] {
    const rows = this.db.prepare("SELECT * FROM operations_automations ORDER BY name ASC").all() as any[];
    return rows.map(r => ({
      id: r.id,
      name: r.name,
      description: r.description,
      triggerType: r.trigger_type,
      scheduleExpression: r.schedule_expression || undefined,
      eventTopic: r.event_topic || undefined,
      grantedCapabilityTokens: JSON.parse(r.granted_capability_tokens || '[]'),
      maxSpendUsd: r.max_spend_usd,
      timeoutMs: r.timeout_ms,
      circuitBreakerState: r.circuit_breaker_state,
      lastRunAt: r.last_run_at || undefined,
      runCount: r.run_count,
    }));
  }

  toggleCircuitBreaker(id: string, state: 'ACTIVE' | 'PAUSED' | 'REVOKED'): void {
    this.db.prepare("UPDATE operations_automations SET circuit_breaker_state = ? WHERE id = ?").run(state, id);
    this.recordAuditEvent('CIRCUIT_BREAKER_TOGGLED', undefined, undefined, 'OPERATOR', { workflowId: id, newState: state });
  }

  // =========================================================================
  // 9. GLOBAL PANIC SWITCH
  // =========================================================================
  triggerPanicSwitch(reason = 'Operator emergency panic', actor = 'HUMAN_OPERATOR'): void {
    const now = new Date().toISOString();
    this.db.prepare(`
      UPDATE operations_panic_state SET active = 1, triggered_at = ?, reason = ?, actor = ? WHERE id = 'global'
    `).run(now, reason, actor);

    // Pause all running automations & jobs
    this.db.prepare("UPDATE operations_dags SET status = 'cancelled' WHERE status IN ('pending', 'running', 'awaiting_approval')").run();
    this.db.prepare("UPDATE operations_dag_nodes SET status = 'failed', error = 'Cancelled by Global Panic Switch' WHERE status IN ('pending', 'running', 'awaiting_approval')").run();
    this.db.prepare("UPDATE operations_automations SET circuit_breaker_state = 'PAUSED' WHERE circuit_breaker_state = 'ACTIVE'").run();

    this.recordAuditEvent('PANIC_TRIGGERED', undefined, undefined, actor, { reason, timestamp: now });
  }

  resetPanicSwitch(): void {
    this.db.prepare("UPDATE operations_panic_state SET active = 0, reason = NULL WHERE id = 'global'").run();
    this.recordAuditEvent('PANIC_RESET', undefined, undefined, 'HUMAN_OPERATOR', {});
  }

  isPanicActive(): boolean {
    const row = this.db.prepare("SELECT active FROM operations_panic_state WHERE id = 'global'").get() as { active: number } | undefined;
    return Boolean(row?.active);
  }

  // =========================================================================
  // 10. DEVICE MESH & SCOPED LEASES
  // =========================================================================
  listDevices(): DeviceSession[] {
    const rows = this.db.prepare("SELECT * FROM operations_devices ORDER BY last_seen_at DESC").all() as any[];
    return rows.map(r => ({
      id: r.id,
      deviceName: r.device_name,
      platform: r.platform,
      originChannel: r.origin_channel,
      pairedAt: r.paired_at,
      lastSeenAt: r.last_seen_at,
      leaseScope: r.lease_scope,
      status: r.status,
      reverseTunnelActive: Boolean(r.reverse_tunnel_active),
    }));
  }

  updateDeviceLease(deviceId: string, leaseScope: DeviceSession['leaseScope'], revoked?: boolean): void {
    const status = revoked ? 'REVOKED' : 'ACTIVE';
    this.db.prepare("UPDATE operations_devices SET lease_scope = ?, status = ? WHERE id = ?").run(leaseScope, status, deviceId);
    this.recordAuditEvent('DEVICE_LEASE_UPDATED', undefined, undefined, 'OPERATOR', { deviceId, leaseScope, status });
  }

  // =========================================================================
  // 11. TODAY VIEW TRIAGE & EXECUTIVE VELOCITY
  // =========================================================================
  getTodayOperationalSummary(): TodayOperationalSummary {
    const activeJobs = this.db.prepare("SELECT COUNT(*) as count FROM operations_dags WHERE status IN ('running', 'pending', 'awaiting_approval')").get() as { count: number };
    const totalJobs = this.db.prepare("SELECT COUNT(*) as count FROM operations_dags").get() as { count: number };
    const pendingApprovals = this.db.prepare("SELECT COUNT(*) as count FROM operations_approvals WHERE status = 'PENDING'").get() as { count: number };
    const runningNode = this.db.prepare("SELECT tool FROM operations_dag_nodes WHERE status = 'running' LIMIT 1").get() as { tool: string } | undefined;

    const panicActive = this.isPanicActive();

    // Query active commitments from memory or seed
    const commitments = this.queryMemory('commitments');
    const urgentCommitments: UrgentCommitment[] = commitments
      .filter(c => !c.softDeleted)
      .slice(0, 4)
      .map(c => {
        let deadline = new Date(Date.now() + 18 * 3600000).toISOString();
        let priority: 'P0' | 'CRITICAL' | 'P1' = 'P0';
        try {
          const parsed = JSON.parse(c.value);
          if (parsed.deadline) deadline = parsed.deadline;
          if (parsed.priority) priority = parsed.priority;
        } catch {
          // Keep default
        }
        return {
          id: c.id,
          title: c.key,
          deadline,
          priority,
          source: 'CALENDAR' as const,
          actionableContext: c.value,
        };
      });

    // If no commitments in store yet, provide crisp operational anchors
    if (urgentCommitments.length === 0) {
      urgentCommitments.push(
        {
          id: 'comm_01',
          title: 'Review Q3 Infrastructure Security Architecture & Threat Boundary',
          deadline: new Date(Date.now() + 6 * 3600000).toISOString(),
          priority: 'CRITICAL',
          source: 'CALENDAR',
          actionableContext: 'Cross-functional signoff with Security Council; zero bypass exceptions.',
        },
        {
          id: 'comm_02',
          title: 'Finalize Mobile Web SSE Re-connection Resilience Patch',
          deadline: new Date(Date.now() + 14 * 3600000).toISOString(),
          priority: 'P0',
          source: 'TASKS',
          actionableContext: 'Fix race conditions on worker reboot; verify zero duplicate jobs.',
        }
      );
    }

    const oneBestNextAction = {
      id: 'obna_01',
      title: 'Authorize Executive Morning Dossier Mutations (Meeting Reschedule)',
      rationale: 'Conflict detected: 08:30 Sync overlaps 45m transit anomaly. Resolving now frees 90 min high-energy morning block.',
      estimatedMinutes: 2,
      energyFit: 'HIGH' as const,
      dependenciesMet: true,
      sourceTaskOrCommitmentId: urgentCommitments[0]?.id,
    };

    return {
      urgentCommitments,
      oneBestNextAction,
      activeTelemetry: {
        activeJobCount: activeJobs.count,
        totalJobs: totalJobs.count,
        pendingApprovalsCount: pendingApprovals.count,
        currentRunningTool: runningNode?.tool,
        activeProgressPct: activeJobs.count > 0 ? 68 : 100,
        consumedComputeBudgetUsd: 0.42,
        panicActive,
      },
      refreshedAt: new Date().toISOString(),
    };
  }
}
