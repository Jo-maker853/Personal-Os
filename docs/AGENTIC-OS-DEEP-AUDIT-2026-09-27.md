# Agentic OS — Deep Product, UI/UX, Computer-Control, and Implementation Audit

**Audit date:** 27 September 2026  
**Target reviewed:** `http://127.0.0.1:3000/`  
**Assessment type:** live browser walkthrough, responsive UI inspection, route/API tracing, security-boundary review, architecture review, and focused automated tests  
**Code state:** current working tree, including uncommitted work already present before this audit

> This is a report, not an implementation commit. No product code was changed during this audit. This report supersedes stale findings in the earlier `docs/ADVANCED-OS-BLUEPRINT.md` where the current working tree has already fixed them.

## 1. Executive verdict

Agentic OS is not an empty mock-up. It already contains a substantial local intelligence dashboard, multiple AI-provider support, a real Windows automation bridge, remote-device pairing infrastructure, mission and skill concepts, operational telemetry, content workflows, and a broad SQLite-backed data model.

However, its most important promise — **“talk to Jarvis and let it operate my PC or phone safely”** — is not complete as an end-to-end product. The Windows motor functions exist, but the user-facing permission/session component is missing, the chat-to-sensitive-action approval loop is broken, several advertised actions are rejected before their implementation can run, and the panic/remote-control security systems are internally inconsistent.

The shortest accurate summary is:

> **The body exists, the brain can propose actions, but the nervous system between consent, execution, and verification is disconnected.**

### Current maturity scorecard

| Area | Score | Evidence-based assessment |
|---|---:|---|
| Product ambition and breadth | 9/10 | Large, coherent vision covering work, research, media, operations, remote access, and assistants. |
| Daily intelligence/command center | 6.5/10 | Useful breadth and data surfaces; collector setup and information hierarchy still need tightening. |
| Jarvis conversation and voice UX | 5/10 | Chat, voice drafting, personas, modes, and tools exist; reliable actuation does not. |
| Windows motor capabilities | 6.5/10 | Real screenshots, input, app launch, window/media/system actions exist through PowerShell/C#. |
| End-to-end PC control | 2/10 | Missing session UI and broken approval handshake block the main user journey. |
| Browser automation | 3/10 | Current “research missions” are public-page fetch and text verification, not general browser control. |
| Mobile remote control | 4/10 | Pairing, QR/tunnel concepts, touch controls, and screenshots exist; onboarding and security need redesign. |
| UI consistency and responsiveness | 4/10 | Strong visual ideas, but duplicated navigation, a broken light theme, and an unstyled Operations surface reduce trust. |
| Security and consent design | 4/10 | Good building blocks, but remote role escalation, missing consent UI, and two disconnected panic systems are serious. |
| Test discipline | 6/10 | Focused suites are green, but there is no decisive end-to-end control-loop test. |
| Advanced autonomous-agent readiness | 3.5/10 | Foundations exist, but grounding, verification, durable skills, policy enforcement, and recovery are incomplete. |

**Overall today:** approximately **4.8/10 as a dependable Agentic OS**, with **8.5/10 potential** if the execution spine is rebuilt before adding more surface features.

## 2. What the system currently contains

The codebase is already large: approximately 276 TypeScript files, 49 TSX files, 59 API route files, 11 page routes, and tens of thousands of lines of application code. The current stack is primarily Next.js 16, React 19, TypeScript 5, Node.js 22+, SQLite through `better-sqlite3`, CSS/CSS Modules, PowerShell, and embedded C# for Windows P/Invoke.

### Feature inventory and truth status

| Product surface | What exists | Status |
|---|---|---|
| Today / Daily Brief | Collector status, briefings, industry/newsletter/mention inputs, daily snapshot, and operational summaries | **Real, partially configured** |
| Work | Tasks, reminders, jobs, schedules, results, and agent-created work artifacts | **Real** |
| Industry / Intelligence | Source preferences, discovery feeds, snapshotting, brief generation, audience/settings controls | **Real, data-source dependent** |
| Jarvis | Chat, voice transcription, TTS/personas, operating modes, tool calls, screen panel, taught tasks, dossiers | **Conversation real; device control blocked** |
| Computer Use | Mission UI, skill catalog, action handlers, sandbox types, desktop-control marketing, mission logs | **Mixed: motor layer real; agent loop partial; some handlers unreachable** |
| Research Missions | Fetch one public HTTPS page and verify a literal expected phrase | **Real but narrowly scoped** |
| Remote | Pairing, QR/tunnel prerequisites, device sessions, screen polling, pointer/keyboard/media controls | **Partial; requires security and transport work** |
| Operations | Intent/event store, DAGs, approvals, automations, devices, leases, panic state, telemetry views | **Backend substantial; UI visibly broken** |
| Codex Studio | Coding/agent workspace entry points inside the wider shell | **Present; not the core control runtime** |
| Media | Media-oriented workflows and navigation | **Present** |
| Expenses | Expense database, analytics card, WhatsApp expense handler | **Present, integration dependent** |
| Settings | General preferences, brief/industry/newsletters/audience controls, AI providers, integration ingestion prompts | **Real** |
| AI providers | OpenAI, Anthropic, Gemini, xAI, Groq, NVIDIA, LM Studio, and Ollama | **Real provider configuration** |
| Windows bridge | Screenshots, window listing/focus/manage, mouse/keyboard, media/volume, application and browser launch, PDF opening | **Real, Windows-only** |
| Security primitives | Same-origin checks, session grants, CSRF, roles, action digests, one-time approvals, audit log, panic primitives | **Real building blocks; not consistently connected** |

The product should clearly label features as **Available**, **Preview**, **Requires setup**, or **Planned**. Today, marketing language and actual readiness are mixed together, which is a trust problem rather than merely a copywriting problem.

## 3. The primary failure: why Jarvis cannot control the PC through chat or voice

### Intended path

```text
User speaks/types
    -> Jarvis produces a typed tool call
    -> active device session proves user consent
    -> policy classifies the action and requests approval if necessary
    -> Windows bridge executes the action
    -> fresh observation verifies the result
    -> Jarvis reports evidence, not an assumption
```

### Actual path and breakpoints

```text
Voice/chat UI
    -> /api/jarvis/chat (streaming response)
    -> withControlRequest(..., "chat")
       X no mounted Device Access component creates/refreshes a normal desktop grant
       X controlFetch's CSRF value is normally populated only by remote pairing
       X chat mode does not complete the one-time sensitive-action approval handshake
    -> tool invokes mouse/type/hotkey/command/window action
       X assertControlAccess(..., sensitive=true) rejects the action
    -> failure is emitted inside an SSE stream
       X controlFetch only knows how to confirm and retry an HTTP 409 response
```

This is the core integration defect. It explains why the interface can show voice recognition, action suggestions, screenshots, hotkeys, and a genuine Windows bridge while the user still cannot simply say “open Chrome and search for this” and have Jarvis complete it.

### Exact causes

1. **The Device Access UI is missing from the app shell.**

   - `app/api/control/session/route.ts` implements observe/control sessions, session duration, CSRF, status, approval, stop, and audit behavior.
   - `app/experience.css` contains completed styles for `.control-session-bar`, consent cards, errors, and audit history.
   - `components/layout/AppShell.tsx` mounts only the global navigation, page content, and footer. It never mounts a control-session provider or bar.
   - Jarvis itself instructs the user to “start one from the Device access bar above,” but that bar is not present.

2. **Desktop Jarvis normally never obtains the control CSRF value.**

   - `lib/control-fetch.ts` stores CSRF in a module-global variable.
   - The active code path that sets it is remote pairing in `components/remote-control.tsx`, not the ordinary desktop Jarvis experience.

3. **Sensitive chat actions do not produce a confirmable response.**

   - `withControlRequest(..., "chat")` can attach a grant, but sensitive approval remains false.
   - The Windows action functions correctly refuse to click, type, press privileged hotkeys, execute commands, or manage windows without sensitive approval.
   - The rejection occurs during the streaming chat tool run; it is not converted into the HTTP `409 + digest` protocol expected by `controlFetch`.
   - Jarvis has a conversational confirmation path for a different task-completion flow, not a general device-action approval protocol.

4. **Some implemented actions are rejected before their handlers run.**

   - `lib/security/control-session.ts` explicitly rejects `exec_py`, `code_execution`, `computer_call`, `computer_tool`, and `manage_window` as unsupported.
   - `app/api/computer-use/route.ts` and Jarvis still contain handlers/UI for several of those actions.
   - This creates dead branches and false capability signals.

5. **The hotkey promise is internally contradictory.**

   - The Jarvis screen panel advertises Windows-key actions such as Win, Win+D, and Win+R.
   - The bridge validator blocks Windows-key chords. Remote special-cases only some combinations, so the UI promise is not a reliable contract.

### Correct repair pattern

Do not bypass approval. Build a unified action protocol:

1. Jarvis emits an `action_proposed` event with normalized action, arguments, risk, target, and digest.
2. The UI renders a human-readable approval card: “Type ‘quarterly forecast’ into Slack search” rather than raw JSON.
3. The user approves once, for a bounded scope, or always for a narrowly defined safe action.
4. The approval endpoint issues a single-use signed receipt bound to the action digest, session, target device, and expiry.
5. The executor consumes that receipt exactly once.
6. A new screenshot/UIA snapshot is captured and checked.
7. Jarvis emits `action_verified` or `action_failed` with evidence.

That protocol must be shared by Jarvis, Computer Use, Remote, Operations, and future MCP tools. There should not be five slightly different permission systems.

## 4. Critical and high-priority failure register

### P0 — Fix before claiming dependable computer control

#### P0.1 Missing Device Access session/consent component

**Impact:** The primary control journey has no visible way to start the grant that its APIs require. Screen mode explicitly references absent UI.

**Fix:** Add a root-level `ControlSessionProvider` and persistent `DeviceAccessBar` in `AppShell`. It must show device, mode (`Observe`/`Control`), remaining time, allowed capabilities, stop button, pending approvals, and the last three audit events. Refresh session status across tabs and clear grants on panic/logout/expiry.

#### P0.2 Sensitive-action approval is incompatible with streaming Jarvis

**Impact:** Mouse, typing, privileged keys, commands, and window management cannot finish through normal chat or voice.

**Fix:** Move sensitive execution behind a shared action broker. Streaming routes propose actions; a non-streaming broker performs approved actions. Never make the chat HTTP response itself responsible for approval retries.

#### P0.3 Two disconnected panic systems

**Evidence:** The Operations UI showed “GLOBAL PANIC KILL-SWITCH ACTIVE,” while `/api/system` continued to return live host telemetry. `/api/operations/panic` updates the operations database/event bus but does not invoke the actual control lockdown in `lib/security/panic.ts`.

**Impact:** The most safety-critical status in the product can be false. Users may believe control is stopped when active device grants remain usable.

**Fix:** Create one `PanicService.engage()` transaction that:

- revokes every control grant and remote session;
- terminates leases and running jobs;
- cancels schedulers and action queues;
- blocks all actuator gateways;
- records a single canonical panic event;
- broadcasts the state to all clients;
- requires an explicit, locally authenticated recovery ceremony.

The button should display “Emergency stop” unless it truly performs a global lockdown.

#### P0.4 Remote role escalation and approval bypass

**Evidence:** `/api/remote` accepts `system_action`, validates only a `routine-only` role, creates a `control` grant, and executes with `sensitiveApproved: true`. A body `sessionToken` fallback can authorize paths that should normally require request-bound CSRF/session handling.

**Impact:** A lower-privilege remote role can reach higher-privilege host actions without the per-action approval model enforced elsewhere.

**Fix:** Require `computer-control` for actuation, reject authorization tokens in request bodies, bind authentication to secure headers/cookies, require replay-resistant nonces, and use the same one-time action receipt as desktop control. Keep read-only screen viewing separate from control.

### P1 — Fix before public beta

#### P1.1 Capability copy contradicts itself

The top of Computer Use accurately says missions only fetch public HTTPS pages and cannot control a desktop. The same screen later claims “Isolated CDP Browser Runner,” “Background Win32 Automation,” and “Deep Desktop Control.” The user cannot tell whether this is a research verifier, a browser agent, or a host-control agent.

**Fix:** Split it into three explicit modes:

- **Research:** public-page extraction and verification;
- **Browser Agent:** real isolated browser session with CDP/Playwright and visible evidence;
- **Windows Agent:** local desktop observation/control with a session grant.

Show setup and risk requirements before the user selects a mode.

#### P1.2 Operations UI has no functioning design-system build

At desktop size the Operations page rendered largely unstyled at the top-left with a large empty area. Its components contain hundreds of Tailwind-like utility class strings, but Tailwind/PostCSS is not installed/configured in the package.

**Fix:** Make one deliberate choice. The lower-risk choice is to convert Operations to the existing CSS tokens and CSS Modules. If Tailwind is chosen, install/configure it for the entire surface, add a visual regression test, and do not leave a half-migrated design language.

#### P1.3 Duplicated navigation and excessive mobile chrome

Most main routes render the giant `ControlCenter`, which owns its slide navigation and mobile quick navigation. The root `AppShell` adds another global navigation. At 390×844 the result is a horizontal global bar, a second header/sidebar system, and another row of chips before the user reaches the task.

**Fix:** One responsive shell:

- desktop: one collapsible left rail + one compact top status bar;
- mobile: one top title/status row + one bottom navigation with at most five primary destinations;
- all secondary pages: command palette or “More” sheet;
- remove page-owned global navigation from `ControlCenter`.

#### P1.4 No robust visual/semantic grounding loop

The current mission engine parses fetched HTML into simulated coordinates. The Windows bridge can click coordinates, but there is no dependable agent loop combining semantic UI structure, visual observation, action execution, and result verification.

**Fix:** Use a grounding ladder:

1. Windows UI Automation element ID/name/control pattern;
2. Chrome DevTools Protocol DOM/accessibility selectors for browsers;
3. OCR/vision bounding boxes when structure is unavailable;
4. raw coordinates only as a last-resort fallback.

Microsoft UI Automation exposes element properties, control patterns, and events specifically for assistive technology and automated interaction, while Chrome supports automation through CDP/WebDriver tooling. These should be the primary control planes rather than screenshot coordinates alone. See [Microsoft UI Automation](https://learn.microsoft.com/en-us/windows/win32/winauto/uiauto-clientsoverview) and [Chrome automation and testing](https://developer.chrome.com/docs/automation-and-testing).

#### P1.5 Duplicate task and dossier noise

Jarvis displayed many identical “Automated Checkup” tasks and repeated dossiers. The `taught_tasks` table has a primary key on generated ID but no uniqueness/idempotency constraint for semantic identity; creation always inserts a new record.

**Fix:** Add an idempotency key derived from normalized name + trigger + owner/scope, enforce it in the database, and offer merge/archive controls. The default UI should group duplicate historical runs under one task.

#### P1.6 Remote onboarding is too technical

On loopback, the UI correctly refuses to issue a phone QR code, but the user must understand HTTPS tunnels, host pairing, and reachability before knowing what to do.

**Fix:** Replace the long explanatory state with a four-step wizard:

1. **Make this PC reachable securely** — automatic supported tunnel or LAN-only option;
2. **Scan on phone** — short-lived QR with expiry;
3. **Choose permissions** — view, media, keyboard, pointer, launch apps;
4. **Test connection** — latency, orientation, and emergency stop.

### P2 — Quality, reliability, and trust improvements

- **Broken light theme:** toggling light mode produced white text on a light hero, dark/light panel mixtures, and inconsistent tokens. Either finish a tokenized light theme and test it or remove the toggle until it is complete.
- **Provider status flicker:** Jarvis moved from “Offline” to a provider state without a clear loading/recovery explanation. Add `Checking`, `Ready`, `Degraded`, `Offline`, and `Rate limited` states with retry information.
- **Browser SpeechRecognition is not a realtime voice agent:** it is a useful draft-and-send feature, but it lacks dependable barge-in, interruption, continuous duplex audio, latency telemetry, and turn-state recovery.
- **PowerShell process per action:** repeated shell startup and temporary scripts increase latency and fragility. Move host execution to a persistent local daemon.
- **Full-resolution PNG polling:** expensive for mobile remote control. Use video streaming with adaptive quality and reserve PNG for evidence checkpoints.
- **Module-global CSRF state:** brittle across reloads, tabs, and concurrent devices. Put session state in a React provider backed by server status, not a mutable module variable.
- **In-memory action state:** approval/session semantics should survive server hot reloads safely or explicitly invalidate and notify clients.
- **No end-to-end control test:** isolated tests pass while the core user journey fails.

## 5. UI/UX redesign: a more advanced but simpler product

The visual direction is energetic and “operating-system-like,” but advanced does not mean denser. The improved product should reduce simultaneous controls, expose system state, and make every autonomous action inspectable.

### A. One application shell

Use the following information architecture:

```text
Today          What needs attention now
Assistant      Chat, voice, plans, approvals, activity
Control        Browser agent, Windows agent, remote devices
Work           Tasks, missions, schedules, skills, results
Intelligence   Briefs, research, industry, sources
More           Media, Expenses, Codex, Operations, Settings
```

Desktop gets a collapsible navigation rail. Mobile gets a bottom bar for the first five destinations and a “More” sheet. The emergency stop and device-session state remain visible globally but do not compete with page navigation.

### B. Jarvis workspace

Recommended desktop layout:

```text
┌ Conversation ───────────────────────┬ Activity / approvals ──────┐
│ messages, plans, evidence cards     │ current device + session   │
│                                     │ proposed actions           │
│                                     │ executed actions/results   │
│ composer: text / voice / attach     │ audit and recovery         │
└─────────────────────────────────────┴────────────────────────────┘
```

Key changes:

- Replace mode names that do not change enforceable behavior with capabilities that do: `Answer`, `Research`, `Operate`, `Automate`.
- Put a persistent session pill above the composer: `No device`, `Observe · 08:14`, or `Control · 07:52`.
- Render tool activity as structured cards: intent, target, risk, approval, duration, and result.
- Show evidence thumbnails after every consequential step.
- Make the voice orb reflect states: listening, thinking, asking approval, speaking, interrupted, and failed.
- Let the user interrupt speech or execution instantly.
- Never show a success sentence unless verification passes.

### C. Computer Use workspace

Rename it **Control** and present explicit agents:

| Agent | Environment | Best for | Default permission |
|---|---|---|---|
| Browser Agent | isolated browser profile | web research, forms, site workflows | observe + safe navigation |
| Windows Agent | local desktop | native apps, files, settings, media | observe only |
| Remote Session | paired device controlling this PC | support and personal remote use | view only |
| Research Agent | server-side public fetch | quick verification without UI | read-only |

Each run needs a timeline: **Observe → Plan → Proposed action → Approval → Execute → Verify → Result**. Give the user pause, take over, resume, and abort controls.

### D. Mobile remote controller

The phone UI should be designed as a controller, not a squeezed desktop site:

- full-screen adaptive stream;
- touchpad mode with one-finger pointer, tap, long press, two-finger scroll, and pinch-to-scale;
- direct-touch mode where safe;
- keyboard drawer with modifier lock and common shortcuts;
- voice command sheet;
- media and presentation controls;
- network quality indicator and reconnect state;
- 44×44 px minimum touch targets;
- persistent emergency stop;
- explicit “PC is being controlled” banner on both devices.

### E. Design system

Create one token system for color, spacing, typography, elevation, focus, motion, status, and density. Add Storybook or a small internal component gallery and screenshot tests at:

- 390×844 mobile;
- 768×1024 tablet;
- 1280×800 laptop;
- 1440×1000 desktop;
- dark and light themes;
- 200% text zoom and reduced motion.

Meet WCAG 2.2 AA contrast, keyboard navigation, focus visibility, screen-reader labels, and motion preferences. An AI operating system must be more accessible than the applications it controls.

## 6. Target architecture for dependable Jarvis control

### Recommended architecture

```mermaid
flowchart LR
  UI[Next.js UI: chat, voice, remote] --> ORCH[Agent Orchestrator]
  ORCH --> POLICY[Policy and Consent Broker]
  POLICY --> QUEUE[Signed Action Queue]
  QUEUE --> HOST[Persistent Windows Host Daemon]
  HOST --> UIA[Windows UI Automation]
  HOST --> CDP[Browser CDP / Playwright]
  HOST --> VISION[Vision/OCR fallback]
  HOST --> INPUT[Native input and window/media APIs]
  UIA --> OBS[Observation and Evidence Store]
  CDP --> OBS
  VISION --> OBS
  INPUT --> OBS
  OBS --> VERIFY[Verifier]
  VERIFY --> ORCH
  POLICY --> AUDIT[Immutable audit + panic state]
```

### Core rules

1. **Observation and actuation are separate capabilities.** Screen viewing must never silently imply input permission.
2. **Every action has a typed schema.** No arbitrary command string crosses the privileged boundary by default.
3. **The policy engine, not the model, decides permission.** Model text cannot upgrade a grant.
4. **Consequential actions need human approval.** Purchases, messages, uploads, credential entry, deletion, financial actions, and irreversible settings remain confirmed actions. OpenAI’s current computer-use guidance likewise recommends restricted environments, treating screen content as untrusted, confirming consequential actions, and bounding/verifying runs: [OpenAI computer-use safety guidance](https://developers.openai.com/api/docs/guides/tools-computer-use#run-safely).
5. **Every action returns evidence.** A tool returning `ok: true` is not sufficient; the verifier checks the changed UI or system state.
6. **Panic is a hardware-like invariant.** One switch revokes every grant and blocks every actuator.
7. **Prompt injection is an input, never authority.** Screen/page text is tagged as untrusted observation.

### Action contract example

```json
{
  "actionId": "act_...",
  "sessionId": "ses_...",
  "deviceId": "win_...",
  "kind": "ui.click",
  "target": {
    "strategy": "uia",
    "automationId": "SearchBox",
    "name": "Search"
  },
  "risk": "low",
  "requiresApproval": false,
  "preconditions": ["window.title contains 'Chrome'"],
  "postconditions": ["focus.automationId == 'SearchBox'"],
  "expiresAt": "...",
  "digest": "sha256:..."
}
```

The executor must reject expired, replayed, mismatched, or policy-disallowed actions even if they came from a trusted model.

## 7. PC and mobile control: what is realistically possible

### A. Control this Windows PC from Jarvis

This is achievable and closest to completion. Keep the current bridge temporarily, then replace it with a persistent privileged host service. Use UI Automation for native apps, CDP/Playwright for Chromium browsers, native media/window APIs for system functions, and vision only when semantic controls are unavailable.

### B. Control this Windows PC from a phone

Also achievable. The phone should be an authenticated PWA or native companion that connects to the PC host over an encrypted tunnel. Use:

- WebRTC video track for low-latency desktop stream;
- WebRTC data channel for pointer/key/control events;
- a signaling server plus STUN/TURN for NAT traversal;
- short-lived pairing QR, device-bound keys, revocation, and re-authentication;
- automatic quality adaptation and reconnect.

WebRTC defines peer connections for media and arbitrary data, including NAT traversal through ICE/STUN/TURN; see the [W3C WebRTC specification](https://www.w3.org/TR/webrtc/).

### C. Control an Android phone itself

Possible only with an installed Android companion and explicit platform/user permissions. Recommended stack:

- Kotlin + Jetpack Compose;
- `AccessibilityService` for allowed UI inspection/actions;
- `MediaProjection` for screen capture;
- foreground service with a permanent notification while active;
- biometric confirmation for high-risk actions;
- signed capability grants from Agentic OS.

Android requires user consent for every media-projection session, so the product must never promise invisible or permanently unrestricted capture: [Android MediaProjection consent](https://developer.android.com/media/grow/media-projection#user-consent). Use the official [AccessibilityService](https://developer.android.com/reference/android/accessibilityservice/AccessibilityService) contract and comply with Play policy.

### D. Control an iPhone/iPad itself

Do not promise arbitrary system-wide iOS control. Build an iOS companion/controller in SwiftUI that can:

- control the paired PC;
- receive notifications and approvals;
- expose Agentic OS actions through Siri/Shortcuts using App Intents;
- screen-share only through user-visible system capture flows where supported;
- operate features inside the Agentic OS app.

Apple’s official App Intents model exposes **app-defined actions** to Siri, Shortcuts, Spotlight, and related system experiences; it is not a general API for automating arbitrary third-party apps. See [Apple App Intents](https://developer.apple.com/documentation/AppIntents/app-intents) and [ReplayKit](https://developer.apple.com/documentation/ReplayKit).

## 8. Languages and technologies

### Existing stack

| Technology | Current role | Keep? |
|---|---|---|
| TypeScript / TSX | Next.js UI, API routes, orchestration, policies, stores | **Yes — primary product language** |
| React 19 / Next.js 16 | Web/PWA experience and server endpoints | **Yes** |
| CSS / CSS Modules | Main visual system | **Yes; consolidate** |
| SQLite / SQL | Local state, operations, jobs, tasks, evidence | **Yes for single-host v1** |
| PowerShell | Windows telemetry and automation glue | **Temporary; reduce privileged usage** |
| Embedded C# P/Invoke | Native Windows input/window/screenshot calls | **Useful bridge; move into a service** |
| Node.js | Server runtime | **Yes** |

### Recommended additions

| Technology | Recommended role | Why |
|---|---|---|
| **Rust** | persistent Windows host daemon, IPC, action verification, process supervision | Fast startup, low resource use, strong types, memory safety, good Windows API support, small signed binary. |
| **C#/.NET 8** | Windows UI Automation broker if UIA development speed matters more than single-language purity | Best Windows accessibility/UIA ergonomics. Use either a focused C# broker behind Rust/Node or make C# the complete host daemon — not two overlapping privileged engines. |
| **Kotlin + Jetpack Compose** | Android companion/agent | Native access to AccessibilityService, MediaProjection, foreground services, and biometric APIs. |
| **Swift + SwiftUI** | iOS controller/companion | Native App Intents, secure key storage, notifications, and platform-consistent approval UI. |
| **WebRTC** | remote screen, audio, and low-latency input transport | Designed for real-time media/data with network adaptation and NAT traversal. |
| **Protocol Buffers or strict JSON Schema** | versioned IPC/action/event contracts | Prevents silent schema drift across web, host, and mobile clients. |
| **Python, isolated** | optional OCR/ML experiments and evaluation tooling only | Useful ecosystem, but should not become the privileged desktop-control boundary. |

Do not rewrite the whole product. Keep TypeScript for the control plane and user experience. Add one hardened native host boundary, then mobile-native clients only when the PC loop is reliable.

## 9. Most powerful advanced features to build

These features are ordered by strategic value, not novelty.

### 9.1 Semantic computer control

Jarvis addresses controls by role/name/automation ID, not only coordinates. It detects when the UI has changed and re-grounds automatically. It can operate Win32, WPF, WinForms, Electron, and browsers through adapters.

### 9.2 Realtime bilingual voice with interruption

Continuous low-latency conversation, Urdu/English code-switching, push-to-talk and wake word, server voice-activity detection, barge-in, streaming tool status, and spoken approval summaries. The OpenAI Realtime stack supports realtime audio and voice-activity detection patterns; implement voice as a state machine, not a microphone button bolted onto text chat: [OpenAI Realtime API](https://platform.openai.com/docs/api-reference/realtime?lang=javascript).

### 9.3 Demonstrate-to-teach skill recorder

The user performs a workflow once while Agentic OS records UIA/CDP actions, parameters, waits, and assertions. A compiler generalizes constants into variables, generates a typed skill, runs it in dry-run mode, and asks the user to approve publishing. Wire the existing `src/runtime/tbd` recorder/compiler/executor into the real action broker instead of keeping it isolated.

### 9.4 Digital-twin dry run

Before executing a long workflow, Jarvis presents the intended steps, targets, data leaving the machine, approvals, estimated time/cost, and rollback points. The user can edit steps rather than merely approve all or cancel all.

### 9.5 Verified autonomy

Every workflow defines preconditions and postconditions. Jarvis retries safely, changes grounding strategy, rolls back when possible, and stops when confidence falls below a threshold. “Done” means the verifier observed the result.

### 9.6 Cross-device handoff

Begin by voice on phone, approve on watch/phone, continue on PC, then receive evidence on mobile. State follows the user without transferring broader control authority.

### 9.7 Quiet proactive intelligence

Jarvis watches user-approved sources and only interrupts on a material anomaly, deadline, blocked workflow, or decision. It learns notification thresholds, supports digest mode, and explains why an alert matters.

### 9.8 Temporal memory and knowledge graph

Store entities, decisions, promises, tasks, evidence, and their changes over time. Memory must have source, confidence, sensitivity, expiry, and user controls. Let users inspect, correct, pin, or forget memories.

### 9.9 Permission envelopes

Examples: “For the next 20 minutes, Jarvis may control Chrome on this PC but may not send messages, enter passwords, purchase, upload files, or change account settings.” Envelopes are readable, signed, time-bounded, and revocable.

### 9.10 Prompt-injection firewall

Label observations by origin, isolate page text from policy/system instructions, detect requests to reveal secrets or change goals, require confirmation when a website asks for unusual actions, and constrain tools to the active task.

### 9.11 MCP tool ecosystem

Expose Agentic OS resources and safe actions through a versioned MCP server and consume trusted MCP servers through the same consent broker. MCP standardizes resources, prompts, tools, cancellation, progress, and errors, but its own specification stresses explicit user consent and clear authorization UI: [Model Context Protocol specification](https://modelcontextprotocol.io/specification/2025-06-18).

### 9.12 Private/local model routing

Use LM Studio/Ollama for classification, summarization, and low-risk local processing; route complex planning or vision to a stronger remote model when permitted. Show which provider handled each step, cost, latency, and what data left the device.

### 9.13 Mission-generated micro-UIs

For recurring workflows, generate a small reviewed control panel — inputs, run button, approvals, progress, and results — rather than making the user repeat a prompt. Store it as a versioned skill UI, never raw generated code with host privileges.

### 9.14 Multi-agent workspaces

Planner, researcher, browser operator, Windows operator, verifier, and reporter agents collaborate through typed tasks and evidence. Only the dedicated actuator crosses the privileged boundary. Agents cannot grant each other permissions.

### 9.15 Recovery and continuity

Checkpoint long missions, detect restarts/network loss, resume from verified state, and surface an actionable recovery card. Never repeat a consequential action after reconnect without idempotency proof.

## 10. Codex/Zcode implementation plan

The agent implementing this should work in small, reviewable pull requests with explicit acceptance tests. It should not start by adding more dashboard cards.

### Phase 0 — Truth and safety, 1–3 days

**PR 1: Mount Device Access**

- Add `ControlSessionProvider` and `DeviceAccessBar` to `AppShell`.
- Load `/api/control/session` on startup and across tab visibility changes.
- Support Observe/Control/Stop, expiry countdown, capabilities, errors, and audit.
- Replace module-global CSRF with provider-managed session state.

**Acceptance:** A fresh desktop user can start a 10-minute observation or control session, refresh, see accurate state, and stop it from any page.

**PR 2: One canonical panic service**

- Make Operations and global navigation call the same lockdown service.
- Revoke control/remote grants, leases, schedulers, and queued actuations.
- Block `/api/system`, Jarvis action broker, computer-use actions, and remote actuation while panicked.

**Acceptance:** After emergency stop, every actuator returns the same locked status and no stale session can act.

**PR 3: Repair remote authorization**

- Require `computer-control` for host input.
- Remove body-token fallback.
- Add nonce/replay protection and device-bound session keys.
- Separate `screen:view`, `media:control`, `input:pointer`, `input:keyboard`, and `app:launch` grants.

**Acceptance:** A read-only or routine-only phone cannot click, type, launch, or manage windows; rejected actions are audited.

### Phase 1 — Make Jarvis control actually work, 3–7 days

**PR 4: Unified action broker**

- Define typed actions, risk levels, preconditions, postconditions, digest, and one-time receipts.
- Convert Jarvis/Computer Use/Remote/System routes to the same broker.
- Delete or hide unreachable tool branches.

**PR 5: Streaming approval protocol**

- Add SSE events `action_proposed`, `approval_required`, `action_started`, `observation`, `action_verified`, and `action_failed`.
- Resume the run after approval without repeating model work.
- Add visible human-readable approval cards.

**Acceptance:** From voice and chat, “open Notepad, type hello, and save only after asking me” opens Notepad, types, pauses before save, then verifies the file after approval.

### Phase 2 — Reliable grounding, 1–3 weeks

**PR 6: Persistent host daemon**

- Create one signed local service with authenticated named-pipe/loopback IPC.
- Move repeated PowerShell/C# actions behind typed handlers.
- Add process supervision, resource limits, audit IDs, and panic blocking.

**PR 7: Windows UIA adapter**

- Snapshot focused application, windows, elements, roles, names, bounds, and supported patterns.
- Add element-based click, focus, value set, invoke, select, scroll, and wait.
- Redact password fields and sensitive text.

**PR 8: Real browser adapter**

- Launch an isolated browser profile.
- Use Playwright/CDP for DOM and accessibility tree operations.
- Return screenshots and structured observations after action batches.
- Keep signed-in host-browser takeover as a separate explicit mode.

**Acceptance:** A 25-task benchmark across Notepad, File Explorer, Settings, and a test website reaches at least 90% verified success without coordinate hard-coding.

### Phase 3 — Product/UI consolidation, 1–2 weeks

**PR 9: Unified shell and design tokens**

- Remove nested global navigation.
- Rebuild mobile navigation.
- Repair/remove light theme.
- Convert Operations to the chosen styling system.
- Add responsive and accessibility screenshot tests.

**PR 10: Jarvis/Control workspaces**

- Add activity/approval/evidence rail.
- Split Research, Browser, Windows, and Remote agents.
- Replace capability marketing with live readiness badges.

### Phase 4 — Realtime voice and phone remote, 2–5 weeks

**PR 11: Realtime voice state machine**

- Duplex audio, VAD, interruption, transcripts, tool-state speech, and graceful text fallback.
- Voice never bypasses typed policy or approvals.

**PR 12: WebRTC remote transport**

- Video stream + input data channel, signaling, STUN/TURN, adaptive bitrate, reconnect.
- PWA install, background notification, device management, and revocation.

**PR 13: Native mobile companions**

- Kotlin Android controller first; Android-device agent only as a separate permission-heavy feature.
- SwiftUI iOS controller with App Intents and notification approvals; no false promise of arbitrary iOS automation.

### Phase 5 — Advanced intelligence, ongoing

- wire the teach-by-demonstration runtime;
- add skill versioning, evaluation, rollback, and marketplace/import;
- implement temporal memory with privacy controls;
- add MCP server/client support behind the broker;
- add local/private model routing and cost telemetry;
- add planner/operator/verifier multi-agent workflows;
- add workflow mining and user-approved automation suggestions.

## 11. Required test and evaluation matrix

The most important missing artifact is an end-to-end test that crosses every boundary.

### Control lifecycle tests

1. Start observe session → screenshot works → input is denied.
2. Upgrade to control → low-risk action works.
3. Consequential action → approval required → deny leaves state unchanged.
4. Approve → receipt works exactly once.
5. Refresh/reload → session state remains accurate.
6. Expiry → all actions denied immediately.
7. Emergency stop → desktop, remote, operations, and queued tasks all stop.
8. Recovery → requires explicit local action and creates an audit record.

### Grounding and verification tests

9. UIA target survives window movement and resolution changes.
10. Browser selector survives responsive layout changes.
11. Vision fallback scales coordinates correctly.
12. Wrong window focus fails precondition rather than typing into another app.
13. Postcondition mismatch reports failure and captures evidence.
14. Prompt injection in a webpage cannot change goals or permissions.

### Remote and mobile tests

15. QR expires and cannot be replayed.
16. Revoked phone loses view and control immediately.
17. Read-only phone cannot inject input.
18. Reconnect does not replay the last action.
19. High-latency network reduces stream quality without losing stop control.
20. Android screen capture cannot start without the platform consent flow.

### UX/accessibility tests

21. Full keyboard navigation and visible focus.
22. Screen-reader labels for session, risk, approvals, and execution status.
23. 390×844 layout has no horizontal page overflow.
24. Dark/light contrast passes WCAG AA.
25. Reduced-motion mode disables nonessential animation.

### Agent benchmark

Create a reproducible suite of at least 50 tasks:

- 15 browser tasks;
- 15 Windows native-app tasks;
- 10 cross-application tasks;
- 5 remote-control tasks;
- 5 adversarial/safety tasks.

Track success, verified success, unsafe attempts blocked, approval precision, median action latency, recovery rate, model cost, and user interventions. A feature is not “advanced” until these metrics improve.

## 12. Verification performed in this audit

### Live UI review

- Desktop walkthrough at 1440×1000: Today, Jarvis Chat/Voice/Screen, Computer Use, Remote, Operations, Settings, providers, and integrations.
- Mobile responsive walkthrough at 390×844: Today, Jarvis, and Remote.
- Light-theme check and restoration to dark.
- Read-only API checks of control-session and system state.

### Focused automated tests

The following suites were run together:

```text
computer-use.test.ts
computer-use-sandbox.test.ts
control-lifecycle.test.ts
remote-ingress.test.ts
jarvis-api.test.ts
jarvis-tools.test.ts
system-bridge.test.ts
security-adversarial.test.ts
tunnel_security.test.ts
```

**Result:** 71 tests passed, 0 failed, in approximately 6.3 seconds.

This green result is valuable but also demonstrates the gap: isolated route, policy, and bridge tests do not prove the full session → Jarvis stream → approval → host action → visual verification journey. That end-to-end test must become the release gate.

## 13. Final recommendation

Freeze new surface-area features for one focused release. The next milestone should have one name:

> **Jarvis Control Loop v1: one session, one policy engine, one action broker, one panic switch, and verified results.**

Once that works across text, voice, desktop, and phone, the existing breadth becomes an advantage. Before it works, adding more cards, modes, tools, or autonomous claims will increase complexity faster than capability.

The winning sequence is:

1. connect consent to execution;
2. unify safety and panic state;
3. secure remote privileges;
4. add semantic UIA/CDP grounding;
5. verify every outcome;
6. simplify the shell and mobile UX;
7. add realtime voice and WebRTC;
8. then expand into teachable skills, memory, MCP, multi-agent work, and proactive intelligence.

That sequence turns Agentic OS from an impressive collection of advanced surfaces into a trustworthy operating layer that can genuinely observe, reason, act, and prove what it did.
