# Deep Work delivery contract

Goal: extend the existing Jarvis/Computer Use engine with durable, bounded long tasks through chat and all six voice modes. Preserve the existing dirty working tree and the supplied Python reference.

Reference inventory: the Python assistant has 18 classes, 136 functions/methods and 25 named TaskAgent actions. Its task loop is limited to 10 steps / 90 seconds. Reuse its action/observation loop, cancellation and bounded execution; extend the app's existing specialist engine rather than importing its Qt interface.

Acceptance:
- Launch and inspect missions from chat, each voice mode, Computer Use and Work.
- Researcher, journalist, engineer, desktop operator and synthesist stages use enforced tool catalogs and actual tool-result evidence.
- Persist every tool dispatch/result. Completed tools are not silently repeated after retries/restarts; ambiguous interrupted mutations require review.
- Manual pause stays paused after restart. Cancellation never becomes failure. Queued work is recovered by the background scheduler.
- Failed/unavailable verification cannot mark work complete. Operator guidance reaches resumed stages.
- Desktop control requires explicit mission delegation from an active control session; a model cannot invent its own grant. Desktop grants expire on restart and require reauthorization.
- Bounded 15–480 minute missions, 15-minute stage attempts, bounded retries, progress, saved deliverables and pause/resume/cancel.

Research informing the design:
- https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents : incremental progress and durable handoff state.
- https://docs.langchain.com/oss/javascript/langgraph/thinking-in-langgraph : checkpointed nodes and explicit interruption.
- https://openai.com/index/computer-using-agent/ : act/observe loops and practical computer-use limitations.

Verification: focused lifecycle/API regression tests; TypeScript, lint and app build; real browser checks of mission access. Live model/desktop execution requires a configured AI provider and a deliberate control grant. No destructive live test actions.

Implementation: shared Deep Work dialog in chat, all six voice modes and Computer Use; configurable focus and budget; terminal handoff; specialist catalogs; tool ledger; fail-closed review; recovery and controls; elapsed-time accounting; exclusive desktop ownership; cancellable provider calls and active script process trees.

Usage:
1. Keep the app server running. Open Deep Work in Jarvis, any voice mode, Computer Use or Work.
2. Enter an objective, choose specialists automatically or a focus, and choose a 30-minute, 1-hour, 4-hour or 8-hour budget. For mouse/keyboard or code execution, explicitly allow desktop control using an active device session.
3. Launch. Inspect the specialist timeline, tool feed, outputs and saved paths. Pause, cancel, resume or provide guidance when needed.

Terminal handoff from the project directory:
```powershell
node scripts/deep-work.mjs "Research current on-device AI and save a sourced report" --minutes 240 --focus research
node scripts/deep-work.mjs "Open the project, build it and verify the result" --minutes 240 --focus software --desktop
node scripts/deep-work.mjs --status MISSION_ID
node scripts/deep-work.mjs --resume MISSION_ID --desktop --answer "I inspected the interrupted action; continue from the observed state"
```

Operational limits: configured AI and its quota, installed applications, network access and OS permissions determine what can execute. This is a bounded specialist system, not a guarantee of every human task. Queued desktop delegation expires after eight hours; execution gets only its remaining runtime budget. Restarted desktop missions need renewed delegation. Paused missions stay paused. An interrupted run is charged conservatively through its recovery time. Native OS calls already in flight can finish before cancellation takes effect. Cancellation stops managed active scripts and their subprocess trees; it cannot undo effects or manage independently detached work launched outside the mission.

Validation evidence: `tests/deep-work.test.ts` covers migration, successful completion, critic failure, uncertain effects, canonical argument protection, crash budgets, cancellation during model/planning/script execution, subprocess cleanup, exclusive desktop ownership, API validation, and SSE replay. Real browser confirmed chat access, all six voice modes, and Computer Use. Logs: `work-deep-work-tests-final.log`, `work-deep-work-typecheck.log`, `work-deep-work-lint-final.log`, `work-deep-work-build-final.log`.

Broader repository checks also run. The full suite has an unrelated routine re-teaching/idempotency failure (`tests/taught-tasks.test.ts`); repository-wide lint reports existing errors outside the new feature. See `work-deep-work-full-tests-final.log` and `work-deep-work-full-lint.log`.

Status: implemented; final build and broad validation being recorded.
