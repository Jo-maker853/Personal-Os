# J.A.R.V.I.S. V5 — Real-Time Multi-Tasker Upgrade Report

**Date:** 2026-09-28 · **Status:** Built, tested (408/408 pass), live on `:3000`

This upgrade turns the Jarvis tab into a real-time, full-PC multi-tasker. It ports the best ideas from last year's Python assistant (`back for main (1).py` — volume engine, tab/window control, process tools, compound-command execution) into the Next.js Agentic OS, at a far deeper level: every command now actuates the **real** Windows host, in real time, through the hardened System Bridge.

---

## 1. The headline fix — "open Notepad and type hello" now works

**Before:** the launcher only accepted a fixed alias catalog. `open notepad and type hello` was parsed as one app named *"notepad and type hello"* → `UNKNOWN_APP` rejection.

**Now, three upgrades work together:**

1. **Universal app resolution** (`lib/server/system-bridge.ts`): any spoken app name resolves through, in order —
   - built-in catalog (notepad, calc, spotify, steam games, `ms-settings:`, …)
   - URI schemes (`steam://`, `ms-settings:`, …)
   - **Registry App Paths** (HKLM/HKCU — where every installer registers its exe)
   - **PATH lookup** (winget/CLI tools)
   - **Start-Menu shortcut search** — fuzzy `.lnk` match across ProgramData + AppData, exactly how you see programs in your own Start menu (WhatsApp, Epic Games, anything installed)
2. **Compound-command engine** (`lib/server/jarvis-agent.ts`): the request is split on spoken separators (*"and then", "then", "also", "after that", "and"*) into a sequential task queue. Each objective gets the full fast-path + agentic-loop treatment:
   ```
   open Notepad and type hello
     ├─ Objective 1 — open Notepad        → launch_application → Start-Process
     └─ Objective 2 — type hello          → real_keyboard_type → SendKeys into the focused window
   ```
3. **Step budget raised**: single objectives now chain up to **12** tool steps (was 5); each compound segment gets a 4-step budget. The system prompt carries explicit recipes (launch → wait → type; browser tab keys; file opening).

## 2. Advanced real-time PC control (new tools, #52–56)

| Tool | What it does |
| --- | --- |
| `find_and_open_file` | Searches Desktop, Downloads, Documents, Pictures, Music, Videos (+ OneDrive variants) recursively for a file/folder by name and opens it with its default app. `reveal:true` selects it in Explorer. |
| `open_folder` | Opens any folder path or known folder (`downloads`, `documents`, …) in File Explorer. |
| `manage_processes` | Lists top processes by CPU/RAM, or **stops** one by name/PID — system-critical processes (csrss, wininit, lsass, …) are hard-protected. |
| `minimize_all_windows` / `restore_all_windows` | Show desktop / bring everything back (Shell COM). |

**The flagship scenario works end-to-end:**
> *"Open the File Explorer, then open the Downloads folder and open the file named gptimage.png"*
> → `launch_application("explorer")` → `open_folder("downloads")` → `find_and_open_file("gptimage.png")` → default photo viewer opens the real file. Real time, on the real PC.

**Ported from the Python assistant and hardened:** volume set/get/mute/unmute/inc/dec (real audio-endpoint COM, not keyboard fakes), media transport keys, tab switching (Ctrl+Tab / Ctrl+W / Ctrl+T), browser back/forward/refresh, window focus/minimize/maximize/restore/close/snap by title, Alt+Tab cycling, screenshots, system telemetry (CPU/RAM/battery/idle), page-to-PDF.

## 3. Multi-tasking everywhere

- **Compound commands** (above) run as a sequential task queue in one turn — guaranteed, model-independent.
- **Background task fleet** concurrency raised **3 → 6** (`lib/server/jarvis-task-engine.ts`) — six objectives run in parallel while you keep chatting; each streams live SSE events.
- **Sub-Agent Guild + Council** unchanged and fully wired: `@forge-1`, `@cipher-9`, `@aegis-7`, `@nexus-4` targeted dispatch, or `council: <objective>` convenes all four with a synthesized verdict.
- **Device lock arbitration**: parallel tasks serialize only when they touch the one physical mouse/keyboard/audio endpoint (FIFO mutex, 45 s acquire timeout, 120 s hard action cap) — analysis, research and knowledge tools run fully concurrent.

## 4. Voice Stage — the beautiful voice section (top of the UI)

New **Voice** button in the Jarvis top bar (PC and mobile) opens a full-screen, glass-morphic Voice Stage built strictly with the existing Obsidian token palette — the v4 chat baseline was not touched:

- **Pulsing radar orb** with three animated rings; color-coded state — sky-blue standby, red listening, amber working/thinking, green speaking.
- **Hands-free conversation**: auto-listens after every reply, barge-in supported (opening the mic interrupts speech).
- **Live transcript** line + last Jarvis reply card while it talks (Edge neural TTS with browser-synthesis fallback).
- **Same brain, same powers**: the Voice Stage streams through the identical `/api/jarvis/chat` pipeline — all 56 tools, Crew persona, compound commands and background spawning work identically by voice. Voice is not a separate assistant; it is the same J.A.R.V.I.S. with a microphone.
- The existing in-chat voice strip keeps working for quick push-to-talk.

## 5. Agent Crew — create your own agents (top-left of Jarvis)

New **Crew** button (first button in the top bar) opens the Crew console:

- **Forge agents**: name + persona/orders (system-prompt text) + capability chips + accent color. Stored persistently in SQLite (`jarvis_crew` table).
- **One tap to switch**: the selected agent instantly routes every chat message, voice command and background task through its persona.
- **Capability gating is enforced server-side**: chips map to whitelisted tool groups — `Device control`, `Code & shell`, `Media & volume`, `Tasks & reminders`, `Research & web`, `Knowledge OS`, `Isolated browser`, `Sub-agents`, or `Everything`. A "Librarian" agent literally cannot actuate your mouse; the deterministic fast paths respect the same whitelist, not just the prompt.
- J.A.R.V.I.S. Core (default) always available with everything unlocked.

**API:** `GET/POST /api/jarvis/agents`, `PATCH/DELETE /api/jarvis/agents/[id]` (mutations behind the control-session guard).

## 6. Complete tool catalog — 56 tools in one brain

`create_task` · `list_tasks` · `complete_task` · `create_reminder` · `get_reminders` · `get_industry_news` · `get_daily_brief` · `get_mentions` · `get_audience_stats` · `research_papers` · `start_background_job` · `get_background_jobs` · `open_url` · `teach_task` · `list_taught_tasks` · `run_taught_task` · `analyze_web_page` · `schedule_taught_task` · `start_computer_mission` · `run_computer_skill` · `teach_computer_skill` · `get_computer_status` · `play_media` · `control_media` · `control_volume` · `take_screenshot` · `save_page_pdf` · `get_system_status` · `list_windows` · `create_mission_plan` · `query_world_state` · `remember_fact` · `recall_memory` · `set_collaboration_mode` · `run_system_watchdog` · `launch_application` ★ · `real_mouse_click` · `real_keyboard_type` · `delegate_subagent` · `open_new_tab` · `execute_command` · `manage_window` · `list_uia_elements` · `uia_invoke` · `uia_set_value` · `browser_agent_navigate` · `browser_agent_click` · `browser_agent_type` · `browser_agent_snapshot` · `browser_agent_screenshot` · `exec_py` · **★ new in V5:** `find_and_open_file` · `open_folder` · `manage_processes` · `minimize_all_windows` · `restore_all_windows`

## 7. Security model — preserved, not loosened

Real-time power did not cost guardrails: PowerShell rides EncodedCommand/temp-file scripts (no quoting escapes), destructive shell patterns stay blocklisted, Win-key chords / Ctrl+Alt+Del / Alt+F4 stay unsynthesizable, critical processes cannot be killed, file search is profile-scoped with traversal rejection, Crew mutations require the control session, and one-time digest approvals still gate the most sensitive device actions.

## 8. Verification evidence

- `npx tsc --noEmit` — clean.
- `npm run build` — full production build succeeds; all routes compiled.
- `npm test` — **408 pass / 0 fail** (1 platform-skipped), including the security-adversarial suites.
- Live smoke on `:3000`: `/jarvis` → 200; `GET /api/jarvis/agents` → `{ok:true, capabilities:[…]}`; malformed `POST` correctly rejected with a validation error.
- Changed paths: `lib/server/system-bridge.ts`, `lib/server/jarvis-device-tools.ts`, `lib/server/jarvis-agent.ts`, `lib/server/jarvis-crew.ts` (new), `lib/jarvis-types.ts`, `lib/server/jarvis-task-engine.ts`, `app/api/jarvis/agents/*` (new), `components/jarvis-assistant.tsx`, `components/jarvis-assistant.module.css`.
