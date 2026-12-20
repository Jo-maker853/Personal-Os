# Agentic OS advancement report

## Current capability baseline

The repository is already a substantial local-first control plane rather than a simple chat UI:

| Area | Evidence in the source tree | Maturity |
|---|---|---|
| Local control surface | `app/`, `components/`, `lib/server/system-bridge.ts` | Advanced |
| Durable operations | `lib/operations/event-store.ts`, `lib/operations/orchestrator.ts` | Advanced |
| Human approval | `lib/operations/paladin.ts`, `lib/security/approval.ts` | Advanced |
| Mission execution | `lib/server/kernel/agent-control-plane.ts`, `lib/server/mission-orchestrator.ts` | Advanced |
| Memory and world state | `lib/server/kernel/knowledge-os.ts`, `world-state.ts` | In progress |
| Recovery and watchdogs | `lib/server/kernel/watchdog-supervisor.ts` | In progress |
| Model/provider routing | `lib/server/kernel/model-router.ts`, `lib/ai-providers.ts` | In progress |
| Remote/device access | `lib/security/*`, `lib/server/tunnel-service.ts` | Guarded, platform-limited |
| Evidence and telemetry | `lib/server/kernel/kernel-store.ts`, operations evidence views | In progress |

## Improvement sections

### 1. Unified kernel observability — implemented

Added `GET /api/kernel/status`, a read-only kernel pulse that combines:

- collaboration mode and emergency-lockdown state;
- active missions, pending tasks, unexpired capability grants, memory, evidence, events, and watchdog counts;
- bounded mission progress summaries;
- the latest world-state facts and kernel events.

This removes the need for dashboards and local automations to fan out across multiple kernel APIs. It deliberately excludes secrets, raw capability parameters, and mutation controls.

### 2. Evidence-backed autonomy

The next high-value step is to require every completed mission to publish a compact verification record containing the observed outcome, expected outcome, confidence, and source artifact. The existing `verificationEvidence`, evidence graph, and critic/verifier types make this a wiring task rather than a new subsystem.

### 3. Reliable self-healing

`watchdog-supervisor.ts` records incidents and rate-limits recovery, but the current recovery action is descriptive rather than a component-specific restart. Add explicit recovery adapters for the scheduler, browser worker, voice worker, and bridge, each with a bounded timeout and a post-recovery probe.

### 4. Model economics and routing

The type system already tracks cost, latency, context, vision, and tool-calling support. Promote those fields into a persisted per-run budget ledger and expose route explanations in the operations evidence view. This enables local-first routing to be measured rather than assumed.

### 5. Safe computer-use expansion

Keep desktop actuation behind the existing approval/session/lease path. The safe advancement is better observation and postcondition verification, not unrestricted automation: capture before/after state, compare against the declared goal, and stop on ambiguity.

### 6. Connector and event fabric

The event bus and ingress router are present. Add connector health, last-success timestamps, retry budgets, and dead-letter visibility so WhatsApp, RSS, Gmail, and remote ingress can be operated as one supervised fabric.

## Evidence and limits

Repository analysis was performed from the checked-out TypeScript/Next.js source and existing tests. A targeted REA JavaScript reconstruction request timed out on this large source tree; no shipped binary behavior is claimed from that attempt. Static source findings therefore remain source observations, while runtime behavior must be confirmed with the project test suite and local smoke checks.
