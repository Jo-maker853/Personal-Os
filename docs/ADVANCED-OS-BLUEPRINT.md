# Agentic OS — Deep Audit & Advanced Blueprint

**Date:** 2026-09-27 · **Scope:** full codebase audit (frontend, backend, security, computer-use, remote/mobile) + research on the 2026 state of the art in personal AI agents.

Every problem below cites the exact file and line. Every advanced feature is grounded in a real 2025–2026 product or paper (sources in §10). Everything is written so each item can be handed directly to an advanced coding model (GPT/Claude/Gemini — "GPT-6 Astra" or whatever you build with) as a self-contained task.

---

## 0. The verdict in 60 seconds

You asked for honesty, so here it is:

1. **Your OS is much bigger than you think** — 61 API routes, ~50 SQLite tables, 8 AI providers, a PowerShell device bridge that really moves your mouse, real WhatsApp crypto, a cloudflared tunnel, 320+ tests. This is a serious engineering achievement for one person.

2. **Part of it is much more fake than you think.** The "autonomous mission planner" is a hardcoded 2-step template. The "screen perception" is regex on raw HTML with fabricated coordinates. The WhatsApp `PANIC` command replies "locked down" but **never actually locks anything**. The most advanced safe-agent runtime you own — `src/runtime/tbd/` (record → compile → dry-run → drift-check → execute) — is **complete, fully tested… and never connected to the app**. Nothing imports it.

3. **Your mobile remote does not work because of 5 specific small bugs — not because the architecture is wrong.** One of them is a one-line spread-operator bug that makes every remote click/typing/hotkey return "Unknown action." Another makes every screenshot request fail with a 403. Exact fixes are in §3. Your phone can work within days.

4. **The UI is three design languages stacked on top of each other**, one of which (Tailwind) is used in ~350 places but **was never installed** — so the whole Operations Centre and Expenses page render unstyled. ~1,800 lines of components are dead, including one showing a **fictional agent roster** (A.D.A.M., FORGE-1, CIPHER-9) that never runs.

5. The biggest single upgrade available to you is not a new feature — it is **wiring your own best code into your own app** (§7, Tier 1).

---

## 1. What you have actually built

Four halves, currently only weakly connected:

| Half | Route | What it is |
|---|---|---|
| **Delivery** | `/` (+ `/intelligence`, `/jarvis`, `/missions`, `/media`, `/codex` — all tabs of the same shell) | Daily brief, industry radar, mentions, newsletters, audience, tasks — served by the 4,842-line `ControlCenter` |
| **Work** | `/work` | `MissionWorkspace` (plan/execute/review) + the buried 2,293-line `RubricWorkWindow` "content studio" |
| **Operations** | `/operations` | A third, separate console: SSE event stream, approvals, memory, automations, panic — visually a different app |
| **Devices** | `/remote`, WhatsApp, `/computer-use` | Phone pairing, tunnel, remote KVM, computer-use console, voice, taught tasks |

**Backend spine (real and good):** `instrumentation.ts` → collectors scheduler; first DB touch → `lib/server/database.ts` (SQLite WAL, schema v6, ~50 tables) → `lib/server/agentic-scheduler.ts` (20s tick: due taught tasks + active missions) → `lib/server/computer-use-engine.ts` → `lib/server/system-bridge.ts` (PowerShell + C# interop: real mouse/keyboard/volume/windows/screenshots).

**Security spine (unusually careful where it counts):** pairing (256-bit token + PIN, lockout) → sessions (HMAC tokens, CSRF, 4 role tiers) → 10-minute control grants with per-action approval, enforced *inside* system-bridge so no path can actuate the device without a grant — plus a hash-chained tamper-evident audit log and a real lockdown switch.

---

## 2. Real vs. simulated — the honest table

| Subsystem | Status | Evidence |
|---|---|---|
| Device bridge (mouse, keyboard, volume, windows, screenshots, PDF vault) | ✅ **Real** | `lib/server/system-bridge.ts:67–719` |
| Control-session gating, pairing, CSRF, roles | ✅ **Real** | `lib/security/*`, adversarial tests pass |
| SQLite persistence (~50 tables, WAL) | ✅ **Real** | `lib/server/database.ts:34–91` |
| WhatsApp webhook crypto, allowlist, approvals, expense pipeline | ✅ **Real** | `lib/gateway/*`, `lib/server/whatsapp-expense-handler.ts` |
| Cloudflared tunnel + QR bootstrap | ✅ **Real** (but see §3) | `lib/server/tunnel-service.ts:314–438` |
| AI layer (8 providers, streaming, failover) | ✅ **Real** | `lib/server/ai.ts` |
| Voice (Edge-TTS, Urdu auto-detect) | ✅ Real (TTS only; ASR is browser-only) | `app/api/jarvis/voice/route.ts` |
| **Mission "AI planner"** | ❌ Hardcoded 2-action template, needs literal URL + expected phrase | `lib/server/mission-orchestrator.ts:22–31` |
| **Screen perception** | ❌ Regex parse of raw HTML, fabricated coordinates, no browser, no vision | `lib/server/computer-use-engine.ts:133–257` |
| **Skill replay** | ❌ `agent_owned` only — clicks never physically happen | `lib/mission-verification.ts:3` |
| **WhatsApp PANIC** | ❌ No-op — replies scary text, never calls `executePanicLockdown` | `app/api/webhooks/whatsapp/route.ts:179–187` |
| **WhatsApp job queue** | ❌ Jobs enqueue to memory; the only worker (`HomeRelayClient` via `/api/relay/jobs`) is **never started anywhere** | `lib/gateway/queue.ts`, `app/api/relay/jobs/route.ts` |
| **Kernel "Agent OS"** (model router, mission DAGs, digital twin) | ❌ Static registry + fixed DAG template | `lib/server/kernel/model-router.ts`, `agent-control-plane.ts:24–54` |
| **Chat fallback without API key** | ❌ Canned regex sentences | `app/api/jarvis/chat/route.ts:217–229, 952–959` |
| **`src/runtime/tbd/`** (the crown jewel: recorder, compiler with HITL, dry-run, drift halting, rollback, HMAC-signed skills, audit chain — 14 adversarial tests) | ⚠️ **Complete and never imported by the app** | only consumer is `tests/tbd-adversarial.test.ts` |
| `src/memory/` (FTS5 + vector memory) | ⚠️ Used only by `/api/executive/brief` and voice | `src/memory/*` |
| `src/life_os/`, `src/runtime/core\|engine\|governance` | ⚠️ No app consumers | — |

**Read this table as your strategy:** Tier 1 of the roadmap (§7) is "make the ❌ rows real by reusing the code you already wrote."

---

## 3. Why remote control fails on your phone — root causes + fix

### The five blockers (P0)

1. **Every remote action returns 400 "Unknown action."**
   `components/remote-control.tsx:592–598` builds `{ action:"system_action", systemAction:…, …, ...payload }` — but `payload` itself contains `action:"click_mouse"` etc., so the spread **overwrites** `action:"system_action"`. The server dispatches on `body.action` (`app/api/remote/route.ts:145`). One-line fix; restores trackpad, buttons, keyboard, hotkeys.

2. **The remote can never pass the device gate → all screenshots/actions 403.**
   `app/api/remote/route.ts:494` mints the control grant with `auth.session.deviceId` (always `dev_*`), but `assertControlAccess` requires `grant.deviceId === "host"` (`lib/security/control-session.ts:78`). Only `/api/control/session` mints `host` grants. Fix: `createControlGrant("host","control")` (keep the controller-session recheck).

3. **Even then, the screenshot payload shape is wrong.**
   Server returns `{name,path,url,bytes}` (`app/api/remote/route.ts:561–565`; same bug `app/api/system/route.ts:337–339`), but the client expects a `data:image/...` string (`remote-control.tsx:908–913`, `computer-use-agent.tsx:398–400`) → TypeError swallowed silently, or the famous broken image `data:image/png;base64,[object Object]`. Fix: return `takeScreenScreenshotBase64()` (system-bridge.ts:1167) as a data URL; add downscale + JPEG for "live" mode.

4. **No viewport meta anywhere.** `app/layout.tsx` has no `export const viewport` → phones render at ~980px virtual width; your 9–13px fonts and touch targets collapse.

5. **A phone can never start a device session.**
   `control-session-bar.tsx:41` sends only `x-control-csrf` but the endpoint requires `x-csrf-token` (`lib/security/session.ts:363–385`); and `isControlSameOrigin` compares against the handler's `http:` request URL while a phone behind the https tunnel sends an `https:` Origin (`lib/security/control-session.ts:39–51`). Fix both (mirror the `x-forwarded-proto` compensation the claim route already does, `app/api/tunnel/claim/route.ts:39–42`).

### Also broken on mobile (P1)

- **Tunnel QR pairing is a lie:** claim page says "Device Paired Successfully," but the tunnel cookie grants nothing on `/remote` — you still need the desktop PIN. Fix in `tunnel/claim/route.ts`: after consuming the bootstrap token, also mint a real `agentic_session` + `agentic_csrf` cookie.
- **Every server restart un-pairs your phone:** session secret is random per process (`lib/security/session.ts:50–51`), sessions in memory. Persist `AGENTIC_SESSION_SECRET`.
- **"Live" screen = full-res PNG every 2.5s** (1–5 MB per frame, each spawning a fresh PowerShell process) over mobile data. Add downscale/JPEG + pause when `document.hidden`.
- **Computer-use console clicks land wrong:** `computer-use-agent.tsx:429–430` sends `pctX*1920` pixels into an API that expects 0–1000 normalized (`system-bridge.ts:1054`). Hardcoded 1920×1080 breaks on other resolutions.
- **`next start` binds 127.0.0.1** (`package.json:18`) — LAN QR can't work in production mode; only the tunnel can.
- Speech input needs https (secure context) — works only through the tunnel today.
- No reconnect UX: on 401/403 the phone just silently dies.

### The minimal fix list (in order)

| # | File | Change |
|---|---|---|
| 1 | `components/remote-control.tsx:592` | Put `...payload` first, re-pin `action:"system_action"` + `systemAction: payload.action` |
| 2 | `app/api/remote/route.ts:494` | `createControlGrant("host","control")` |
| 3 | `app/api/remote/route.ts:561`, `app/api/system/route.ts:337` | Return base64 data-URL screenshots |
| 4 | `app/layout.tsx` | `export const viewport = { width:"device-width", initialScale:1, viewportFit:"cover" }` |
| 5 | `lib/security/control-session.ts:39–51` | Honor `x-forwarded-proto` in same-origin check |
| 6 | `components/control-session-bar.tsx:41` | Send `x-csrf-token` from the cookie |
| 7 | `app/api/tunnel/claim/route.ts` | Mint real session cookies at claim time (QR truly pairs) |
| 8 | `lib/server/session.ts` | Persist the signing secret across restarts |
| 9 | `components/remote-control.tsx:2587+` | Pointer Events (`onPointerDown/Move/Up` + `setPointerCapture`) instead of touch-only; two-finger scroll; long-press = right-click |
| 10 | `components/computer-use-agent.tsx:429` | Send 0–1000 normalized coordinates |
| 11 | `package.json:18` | `next start --hostname 0.0.0.0` (production LAN) + document firewall rule |
| 12 | `components/remote-control.tsx` | Reconnect banner on failures; 401 → clear tokens → show PIN card; pause loop when tab hidden |

**Milestone M0 below is exactly this table.** After M0, "open the desktop on my phone" works: paired QR → https tunnel → touch KVM with real frames and real input.

---

## 4. The UI/UX problems — ranked

1. **Tailwind classes everywhere but Tailwind is not installed** (`package.json` has no tailwind; `app/globals.css` has no tailwind directives). Operations Centre, Expenses page, and the `<body>` of every page are effectively **unstyled** (~350 dead class usages). `components/operations/operations-centre.tsx:279–455`, `app/expenses/page.tsx:13–33`, `app/layout.tsx:23`.
2. **Three competing design languages:** the violet "Obsidian" token system (`app/globals.css`, 3,536 lines) for the ControlCenter; a *second* teal system (`app/experience.css`) for nav/work/session-bar; and dead Tailwind (zinc/indigo) for Operations/Expenses. Two different shells are visibly stacked on one screen (nav `#0b1219` vs sidebar `#0a0e1a`).
3. **Light theme is broken by design:** `globals.css` defines light tokens, but `experience.css` has **zero** `data-theme` rules — toggling the theme changes half the app.
4. **Triple navigation:** UnifiedNavBar (global) + ControlCenter's own 18-item sidebar + ControlCenter's separate mobile top-nav = two–three nav rows on a phone. `control-center.tsx:166–185, 4580–4613`.
5. **~1,800 lines of dead UI:** `work-workspace.tsx` (548 lines — imported at `control-center.tsx:112`, **never rendered**, contains the fictional agent roster), `computer-chatboard.tsx` (508), `agent-command-deck.tsx` (277), `agent-identity-card.tsx` (185), plus 637 lines of orphaned `agent-cockpit.module.css`.
6. **Two different "Missions" screens hitting two different endpoints:** `mission-control.tsx:32` (`/api/computer-use`) vs `mission-monitor.tsx:26` (`/api/computer-use/missions`) — both reachable, showing different data.
7. **Two components named `TodayView` with different meanings** (`control-center.tsx:740` vs `operations/today-view.tsx:25`) and two "Today" tabs.
8. **Your best work window is buried and labeled "legacy":** the 2,293-line `RubricWorkWindow` is only reachable via Work → studio, inside a box literally classed `.legacy-studio` (`mission-workspace.tsx:68`).
9. **Internal jargon leaks into the UI:** "PALADIN v1.0" badge, "DESKTOP IPC", "Rehydrating Today executive triage…" (`operations-centre.tsx:290,441`, `today-view.tsx:30`), truncated nav label "Change D" (`control-center.tsx:175`), emoji in controls ("💡 Tip…", "All Tabs ☰").
10. **Mouse-only or touch-only interactions:** audience charts are hover-only (`audience-insights.tsx:137`); remote trackpad is touch-only (no mouse → can't even test from desktop); computer-use screenshot is click-only.
11. **Inline style chaos in work surfaces:** `rubric-work-window.tsx` (264 inline styles / 179 hardcoded hex), `remote-control.tsx` (246/197), `agent-os-mission-hud.tsx` (232/138). Unthemeable, unpolishable as-is.
12. **Different breakpoints in adjacent shells** (globals: 1180/900/620/1200; experience: 900/650/700/520) → mid-page misalignment on tablets.

---

## 5. UI Polish Plan — "One OS, one skin"

**Decision 1 — keep ONE design system.** The Obsidian token system in `globals.css` is the strongest base (real tokens, gradient accents, a light theme attempt). Absorb the ~40 useful tokens from `experience.css` into it, then delete `experience.css` and migrate its selectors.

**Decision 2 — one navigation.** UnifiedNavBar only. Delete the ControlCenter sidebar duplication (keep tabs *inside* the content area, not as a second nav) and the separate mobile nav; use a bottom tab bar on phones if you want mobile-first feel.

**Decision 3 — fix Tailwind or remove it.** Two options; pick one:
- **(Recommended)** Install Tailwind v4 properly (`@import "tailwindcss"` in globals.css + the Vite/Postgres-free PostCSS plugin for Next) → Operations + Expenses instantly become styled and responsive. ~350 existing class usages start working for free.
- Or strip the classes and rewrite those surfaces with CSS modules (more work, same result).

**Kill list (delete, don't refactor):** `work-workspace.tsx`, `computer-chatboard.tsx` + its module CSS, `agent-command-deck.tsx`, `agent-identity-card.tsx`, orphaned `agent-cockpit.module.css` usages, the dead `/work`+`/remote` branches in ControlCenter's pathname sync (`control-center.tsx:3644–3647`), the fictional agent roster, the "Back to Control Center" breadcrumb on `/expenses`.

**Rename/fix:** "Change D" → "Diff Studio"; unify "Daily Brief"/"Brief" labels; one `TodayView` name; remove PALADIN/DESKTOP IPC jargon from user-visible text (move to tooltips if you like the flavor); remove emoji from buttons.

**Theme:** make `data-theme` actually cascade (all work-surface colors read tokens, zero hardcoded hex in TSX). Or drop the light toggle until the token migration is done — a broken toggle is worse than none.

**Mobile pass:** viewport export (§3 #4), one breakpoint scale everywhere (640/1024), touch targets ≥44px, `touch-action` set on the remote canvas, charts tap-not-hover.

**The monolith:** `ControlCenter` (4,842 lines) should become a thin shell + 22 lazily-imported tab components. Don't do this in one PR — extract one tab per PR, starting with the ones you touch anyway (missions, settings). Note: this repo's Next.js is customized — read `node_modules/next/dist/docs/` before restructuring routes/layouts (per AGENTS.md).

---

## 6. Delivery vs Work — the clean target architecture

Your instinct was right, and the audit confirms: you effectively have **three** stacks (Delivery, Work, Operations) with no shared client state, three fetch/poll domains, and duplicated concepts ("work" exists three times; "missions" twice; "today" twice; "TodayView" twice).

**Target (converge, don't rewrite):**

```
ONE design system (globals.css tokens)      ← §5
ONE session/nav shell (AppShell)            ← exists
ONE data layer (a small React context that
  owns settings, session, brief, missions
  state; SSE for operations only)           ← NEW, ~300 lines
THREE surfaces, each read-only vs mutable:
  Delivery  = /            (consume: brief, tasks, reminders)
  Work      = /work        (produce: missions, drafts, skills)
  Command   = /operations  (govern: approvals, memory, panic)
ONE missions engine behind /api/missions    ← merge the two
  computer-use mission UIs into one component
```

Practical steps: (1) merge `mission-control.tsx` + `mission-monitor.tsx` into one mission surface on `/api/computer-use/missions`; (2) build the shared data-layer context and feed it to ControlCenter/MissionWorkspace/OperationsCenter; (3) promote the RubricWorkWindow from `.legacy-studio` burial to a first-class Work tab (it's your most feature-dense surface); (4) then progressively slim `ControlCenter`.

---

## 7. THE FEATURE ROADMAP

### Tier 1 — Make what exists REAL (highest leverage, 2–3 weeks)

| # | Feature | What it means here | Uses what you already have |
|---|---|---|---|
| 1.1 | **Remote/mobile repair (M0)** | §3 table, all 12 items | Everything exists; only wiring bugs |
| 1.2 | **Wire in the TBD runtime** ★ | The teach feature becomes genuinely safe and real: record → compiled skill with anchors + pre/postconditions → **mandatory dry-run** → drift halting → rollback → HMAC-signed skills with SemVer + audit chain. This is your differentiator — almost no consumer agent has verified replay | `src/runtime/tbd/*` is finished and tested; connect it to `computer-skills-store` + `system-bridge` real input |
| 1.3 | **Real screen grounding** ★ | Replace regex-HTML "perception" with (a) Windows UI Automation accessibility tree for native apps, (b) CDP into Chrome for web (element tree + Set-of-Mark numbered overlays on screenshots for the vision path). Your own `computer-use` skill already proves CDP works beautifully on this machine | `lib/server/computer-use-engine.ts:133–257` rewrite; `system-bridge` for input |
| 1.4 | **Native function-calling loop** | Replace the 42-tool prompt + regex-JSON extraction (`app/api/jarvis/chat/route.ts:119–165, 231–248`) with each provider's native tool API → fewer parse failures, multi-tool turns, parallel calls | `lib/server/ai.ts` already streams; add `tools` param per provider |
| 1.5 | **WhatsApp becomes real** ★ | In-process worker leases the existing job queue and maps intents to system-bridge (screenshot/status/media/hotkey); `PANIC` calls `executePanicLockdown()` + stops tunnel; screenshots replied as images; voice notes → whisper → intent. Your phone then always works even when the browser doesn't | `lib/gateway/*` (queue, policy, approvals, Meta adapter) all exist and are tested |
| 1.6 | **Security closure** | Add session/CSRF to the ~50 unauthenticated routes (or gate them behind the session cookie + same-origin); persist session secret; keep `dev --hostname 0.0.0.0` only behind the pairing gate; harden `isBlockedCommand` into a real allowlist/parser (blocklist is trivially bypassed: `curl … \| iex`, `-enc`) | `lib/security/session.ts` covers most; apply `withControlRequest`/`validateRequestSecurity` to data routes |

### Tier 2 — Power features (1–2 months) — daily-work multipliers

| # | Feature | Why it changes your day | Basis |
|---|---|---|---|
| 2.1 | **Sleep-time consolidation ("the OS dreams")** ★ | Every night at idle: replay the day's chats/missions/expenses → extract durable facts → update profile → draft tomorrow's priorities → prune stale memory. You wake up and it already knows your day | Letta sleep-time compute (2025); you already have `src/memory` (FTS5+vectors) + `agentic-scheduler` tick |
| 2.2 | **Temporal memory graph** | Facts carry valid-from/valid-to: "my rent is $1,800" auto-invalidates when you move; "where did I live last year?" answers correctly | Zep/Graphiti architecture; upgrade `src/memory` atoms |
| 2.3 | **Anticipatory Brief 2.0** ★ | The brief becomes an *action surface*: delivered to WhatsApp at wake-time, every item tappable to trigger a mission ("confirm meeting", "pay bill"), ranked by sleep-time priority, interrupting only for genuine urgency | Lindy/Catch/FloatBoat pattern (2026); you have `/api/executive/brief` + WhatsApp outbound |
| 2.4 | **Eval-gated skill promotion** ★ | Recorded skills must pass an automated eval (fresh-state replay + LLM-judge + edge variants) before they're "trusted" to run unattended; failing skills auto-demote with a WhatsApp alert. Your library visibly levels up with receipts | Voyager/SkillWeaver; your tbd `audit.ts`/`registry.ts` give SemVer + HMAC to build on |
| 2.5 | **Self-verification pass** | After every mission step, a cheap second model call verifies the outcome against the goal before proceeding, one auto-retry | Self-Grounded Verification (2026); converts ~70% one-shot success into completed missions |
| 2.6 | **Mission dry-run simulator** ★ | Before destructive actions: replay the plan and show a predicted before/after diff for approval — "here is exactly what I will do" | World-model planning; pairs with 1.2's dry-run |
| 2.7 | **Attention-aware timing** | Briefs/notifications delivered when you're actually interruptible (idle, between meetings); respects flow | MemFlow / agihouse lesson: restraint beats eagerness |
| 2.8 | **Local-model tier** | Cheap tasks (classification, memory extraction, SoM grounding) to Ollama/LM Studio; frontier APIs only for hard steps; whole OS survives offline | You already ship 8 providers incl. Ollama/LM Studio |
| 2.9 | **Token & cost metering** | Per-mission/per-skill/per-model cost attribution, monthly trends, skill ROI ("this skill saved $3.10/month") | Goldman: 24× token growth by 2030 — engineering discipline, not vibes |
| 2.10 | **Realtime voice loop with barge-in** ★ | faster-whisper streaming ASR → LLM → sentence-chunked Kokoro/Piper TTS, ~500ms, echo-aware interruption — talk over it mid-sentence like a person, all on your CPU | 2026 consensus stack; you have TTS + mic plumbing already |

### Tier 3 — THE SHOCK LIST ★ (features nobody expects a personal OS to have)

| # | Feature | The moment people say "no way" |
|---|---|---|
| 3.1 | **Parallel mission fleet** | Fan a goal out to 3–10 worker agents in isolated Chrome profiles/Windows sessions simultaneously; a lead agent merges results. Five errands at once, on your own PC, watched live | 
| 3.2 | **Prompt-injection firewall** | Every web page/email/WhatsApp text a mission reads passes a filter that strips imperative language and quarantines suspicious content to a sandboxed no-tools model — the main agent *never sees raw attacker text*. "A webpage told my agent to do something" becomes impossible |
| 3.3 | **Agent honeypots + canary tokens** | Plant decoy credentials, a fake wallet file, a poisoned skill. If a mission ever touches one: instant halt, full snapshot, alert. You get *proof* when something goes off-script — a security feature no consumer agent ships |
| 3.4 | **Expose the whole OS as an MCP server** | Claude Desktop, ChatGPT, any MCP client can drive your calendar/expenses/missions/screen. Overnight, your OS becomes a platform other agents plug into. (MCP is the settled 2026 standard; A2A is the emerging agent-to-agent one — an "Agent Inbox" is the natural follow-up) |
| 3.5 | **Workflow mining → self-teaching** | Passively (with consent) notice the 6 clicks you repeat every morning, cluster them, and offer "want me to record this as a skill?" The OS teaches *itself* from your habits — and the day it names a routine you hadn't noticed is unforgettable |
| 3.6 | **Ambient meeting memory** | WASAPI-loopback meeting transcription → summary → action items into the temporal memory. "What did I promise Priya on Tuesday?" answered instantly. No pendant hardware |
| 3.7 | **Cross-device mission handoff** | Start a mission at the desk, continue/watch/approve from phone or WhatsApp — Claude Cowork's desktop→mobile continuation pattern, which you're 70% positioned for after M0 |
| 3.8 | **Generative micro-UIs for missions** | Instead of chat text, each mission renders its own live control panel (progress, maps for bookings, comparison tables). Watching an agent draw its own dashboard mid-task looks like science fiction |
| 3.9 | **Formal permission envelope** | Long missions declare a permission scope (sites, paths, spend cap); drifting beyond it pauses and requires re-approval — NVIDIA's formal-methods idea as a simple state machine. Kills the "it had email access, why is it in my bank?" failure class |
| 3.10 | **Agent collaboration bus** | Your own agents (voice Jarvis, mission runner, brief engine) coordinate over a local bus with shared blackboard memory — Jarvis answers "is the report done?" by *asking* the mission agent, mid-conversation |

---

## 8. Discipline-by-discipline hardening

**Cybersecurity engineer's list (do M0-era, in order):**
1. Close the unauthenticated mutating surface (~50 routes) — biggest risk, especially with `next dev --hostname 0.0.0.0` on your LAN (`app/api/operations/panic` is triggerable by anyone on the network today).
2. Fix the remote grant/deviceId mismatch (§3 #2) — it's also a correctness bug.
3. Replace `isBlockedCommand` substring blocklist (`system-bridge.ts:300–332`) with an allowlist + parser; it's bypassable (`curl \| iex`, base64 `-enc`, `mshta`).
4. Persist session secret; move sessions from memory to SQLite (restarts currently un-pair phones and wipe the audit chain).
5. WhatsApp `PANIC` → real lockdown (§7 1.5).
6. Then the advanced layer: injection firewall (3.2), honeypots (3.3), permission envelope (3.9). Your adversarial test suites (`security-adversarial`, `tbd-adversarial`, `whatsapp-adversarial`, `tunnel_security`) are genuinely good — extend them with each fix.

**AI-research engineer's list:** hybrid grounding (1.3) → self-verification (2.5) → dry-run world-model checks (2.6) → eval-gated promotion (2.4) → then fleet (3.1). Each stage is measurable: track mission success rate per stage (OSWorld-style: define 20 personal tasks as your permanent benchmark and re-run them after each change).

**ML/DL engineer's list:** local tier via Ollama (2.8); Whisper/Kokoro on-device voice (2.10, wake word later); embeddings + FTS5 you already have → upgrade to temporal graph (2.2); token metering (2.9) to keep costs sane.

**Software engineer's list:** viewport + PWA manifest (installable phone app!) · one design system (§5) · shared data layer (§6) · split ControlCenter incrementally · CI gate already exists (`npm run check`) — add `next build` + smoke to every milestone · remember this repo's Next.js is customized: read `node_modules/next/dist/docs/` before route/layout surgery (AGENTS.md).

---

## 9. Build order

| Milestone | Time | Ships |
|---|---|---|
| **M0 — "Phone works"** | 1–2 days | §3 fix list (12 items) + viewport. Remote from mobile genuinely works. |
| **M1 — "Trust"** | 3–5 days | WhatsApp real (worker + PANIC + screenshots + voice notes) + security closure (Tier 1.5/1.6) + kill dead UI (§5 kill list) |
| **M2 — "Real agent"** | 2–3 weeks | TBD runtime wired (1.2) + real grounding (1.3) + native tool calling (1.4) + self-verification (2.5). Missions become actually autonomous and safe. |
| **M3 — "One OS"** | 1–2 weeks | Design-system unification + shared data layer + merged missions UI + Work promotion (§5, §6) |
| **M4 — "Daily multiplier"** | 3–4 weeks | Sleep-time consolidation, Brief 2.0, temporal memory, skill evals, dry-run simulator, voice loop (Tier 2) |
| **M5 — "Shock"** | ongoing | Fleet, injection firewall, MCP server, honeypots, workflow mining (Tier 3) |

Hand each milestone item to your coding model as one task with its file:line context from this report; run `npm run check` after each.

---

## 10. Key sources (research, Sept 2026)

ChatGPT Agent (openai.com) · Claude Cowork & Cept (aitoolsreview.co.uk) · OpenClaw/Moltbook (browseract.com) · OSWorld-Verified & GPT-5.4 75% (theaiconsultingnetwork.com; alphaxiv) · Self-Grounded Verification (openreview.net) · ReVision token efficiency (arxiv.org) · Kimi 300-agent fleet (roycelua.com) · Mem0/Zep/Letta comparison (github.com/gengzll/agent-memory-lab; beri.net) · Sleep-time compute (letta.com; arxiv.org) · Proactive briefs: Lindy/Catch/FloatBoat (aimagicx.com; catchagent.ai; barchart.com) · AI-hardware restraint lesson (blog.agihouse.org) · Voice latency stacks (gradium.ai; deepgram.com; livekit.com; picovoice.ai) · Remote touch conventions (github.com classic remote-viewer; davidmacd.com) · Neko/Deskreen/Guacamole (starlog.is) · ICON prompt-injection defense & dual-LLM (arxiv.org; fortra.com) · prompt-shield-ai, shellward, canaries (pypi.org; lobehub.com) · Formal permission methods (nvidia.github.io) · Voyager/SkillWeaver/evals (huggingface.co/papers; braintrust.dev; arxiv.org RECAP) · Orchestrator-worker (anthropic.com; platform.claude.com) · MCP/A2A/ACP (onereach.ai; agnt.one) · Agentic economy (blog.base.org; goldmansachs.com; imf.org) · Meeting memory (screenpipe.com; vibe.us).

---

*Generated from a 4-agent parallel audit (frontend, backend/security, computer-use/remote, web research) — every finding above cites file:line evidence from this repository.*
