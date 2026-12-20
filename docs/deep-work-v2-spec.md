# Deep Work v2 — Long-Task Autonomy Engine

Derived from: user brief 2026-09-29 + feature analysis of the standalone Python assistant
(`TaskAgent` plan→validate→act→observe loop, step/time caps, cancellation, blocked-label
safety, progress reporting). Agentic OS already has the pieces (66-tool agent loop, control
grants, real mouse/keyboard bridge, task engine, mode engines); this adds the missing
**long-haul, durable, multi-agent mission layer** on top.

## Goal

The operator types one objective (chat, any voice mode, or the Work page) and walks away.
The system plans the work into specialist-agent stages, executes them for hours with its
own mouse/keyboard and research/code tools, verifies each stage, checkpoints everything to
SQLite (survives restarts and auto-resumes), and leaves a stage-by-stage timeline +
deliverables the operator can inspect on return.

## Acceptance

- WHEN a message matches a long-haul objective (explicit "deep work mission", "while I'm
  away/out", "handle everything", "spend the next hour(s)", "long task", "start to finish")
  THEN the agent hands off to a Deep Work mission from ANY voice mode and chat, and replies
  with the mission id + stage plan.
- WHEN tools `deep_work_start` / `deep_work_status` / `deep_work_list` are called
  THEN the model can launch and track missions conversationally.
- WHEN a mission runs THEN each stage is executed by `runAgentTurn` under a specialist
  directive (Researcher / Journalist / Software Engineer / Desktop Operator / Synthesist),
  gated by a critic verification pass with one retry, and checkpointed to SQLite after
  every stage.
- WHEN the server restarts mid-mission THEN the mission auto-resumes where it left off.
- WHEN the operator opens Work → Deep work THEN they see missions, live SSE stage
  progress, artifacts, and can pause / resume / cancel / answer an awaiting mission.
- One runnable success check: POST /api/jarvis/deep-work with a small research objective →
  mission completes ≥1 researcher stage + synthesist debrief, deliverable recorded.

## Non-goals

- No restyling of existing v4 chat UI / Voice Stage (baseline locked).
- No new destructive capabilities: same device lock, approval flow, power guardrails apply
  inside every stage turn (mission stages inherit them via runAgentTurn).
- No parallel stage execution inside one mission (sequential, careful); missions queue.

## File map

| File | Change |
| --- | --- |
| `lib/server/deep-work-store.ts` | NEW — SQLite tables deep_work_missions/stages/events + CRUD |
| `lib/server/deep-work-engine.ts` | NEW — specialists, planner, stage runner, critic, pump, SSE pub-sub, boot recovery |
| `lib/server/jarvis-brain.ts` | + `isLongHaulRequest` classifier |
| `lib/jarvis-types.ts` | + `deepWorkInternal` marker on JarvisChatRequest, deep_work tool arg types |
| `lib/server/jarvis-agent.ts` | + 3 tools in spec/switch/labels, + escalation before runObjective |
| `lib/server/database.ts` | + initializeDeepWorkStore in init chain |
| `app/api/jarvis/deep-work/route.ts` | NEW — GET list, POST create |
| `app/api/jarvis/deep-work/[id]/route.ts` | NEW — GET detail, POST pause/resume/cancel/answer |
| `app/api/jarvis/deep-work/[id]/stream/route.ts` | NEW — SSE live mission stream |
| `components/deep-work-panel.tsx` | NEW — Work page Deep Work view (list, timeline, controls) |
| `components/mission-workspace.tsx` | + "deepwork" view slot |

## Risks & mitigations

- Circular import agent↔engine → engine dynamically imports `runAgentTurn`; agent's static
  import of engine stays one-directional.
- Runaway missions → per-stage wall-clock abort (15 min), mission time budget (4 h),
  stage cap (10), one retry per stage, then mission pauses awaiting the operator.
- Planner LLM failure → deterministic fallback stage plan per objective keywords.
