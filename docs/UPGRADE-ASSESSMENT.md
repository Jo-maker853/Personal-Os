# Engineering upgrade — 23 September 2026

## Observed architecture and baseline

Next.js 16.2 App Router, React 19, TypeScript, SQLite, local JSON work state, server-side provider settings, RSS/sitemap collectors, SSE Jarvis chat, Windows PowerShell bridge, and a separate paired-device security subsystem. No native mobile agent or WebRTC media transport is installed. The working tree already contained substantial unfinished changes; this upgrade builds on those files without resetting them.

Baseline: app started on port 3100; 359 passing tests, one failure in security-adversarial (a supposedly valid-CSRF system action returned 500), one skip. Industry rendered a mixed queue of 30 selected stories. The UI hardcoded AI-lab chips and conflated the topic chip with the search box. Collection already provides canonical deduplication, relevance scoring, source diversity, and a 24-hour window. Missing UI facets, rather than missing collectors, explain why everything appears together.

Confirmed risks: computer-use and Jarvis bypass the separate remote approval flow; input modes can default to borrowing real devices; mission progress advances even on failed/simulated actions; synthetic DOM coordinates are not desktop coordinates; shell execution is not a sandbox; header-based locality is not authentication. Existing top navigation displays invented WA/lease status and uses Tailwind-style classes without a Tailwind build dependency. Work has a very large mixed-purpose layout. QR loopback URLs cannot connect another device.

## Feasibility and implementation sequence

| Improvement | Feasibility | Dependencies / boundary |
|---|---|---|
| Industry facets, search, saved interests, publisher muting, density, transparent ranking | High | Existing live collector and settings; freshness depends on publishers and network |
| Work planning / execution / review interface | High | Existing work API; retain legacy content studio for all specialist functions |
| Spacious Jarvis and configurable brief | High | Existing SSE chat and saved briefs; browser voice varies by browser |
| Expiring consent sessions and explicit device selection | High on Windows host | Existing bridge; trusted local consent; no automatic discovery of arbitrary devices |
| Safe mission checkpoint/recovery | High for fetched public pages | Existing durable mission store; verified read-only actions only until a real browser executor is integrated |
| Generic autonomous desktop workflows | Partial | Native observation, action-level approvals, exact postconditions, isolated worker required |
| Remote connectivity/status | Partial | Existing authenticated pairing/tunnel; no real video or WebRTC data channel currently |
| Native mobile control | Not available in this web app | Android companion and OS consent; Apple capture APIs do not establish general third-party input control |
| Gemini Live native audio | Feasible integration, deferred | Configured provider credentials, ephemeral Live tokens, audio streaming and interruption tests |

Implementation order: deterministic news selectors; Work replacement with preserved specialist studio; session UI and server enforcement; mission verification/recovery; spacious assistant/brief and shared responsive styling; focused regression tests, whole-suite checks and browser verification.

## Current technology research

- [Gemini computer use](https://ai.google.dev/gemini-api/docs/computer-use): the application executes model-suggested actions and must handle safety confirmations. A model is not an OS permission grant. Integrate behind a real observation/action adapter, not a simulated motor animation.
- [Gemini Live ephemeral tokens](https://ai.google.dev/gemini-api/docs/live-api/ephemeral-tokens): short-lived browser credentials for Live API; never expose a persistent provider key. Retain text/browser speech fallback until a native audio transport is tested.
- [Browser screen capture](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getDisplayMedia): secure context, transient activation, and fresh permission each capture. Voice alone cannot bypass the browser picker.
- [Windows SendInput](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-sendinput): input is limited by UIPI to equal/lower integrity processes. Do not elevate or bypass UAC.
- [Android media projection](https://developer.android.com/media/grow/media-projection): explicit per-session screen-capture consent and stop callbacks. Requires a native companion; capture is not input injection.
- [Apple ReplayKit](https://developer.apple.com/documentation/replaykit): recording and broadcasting capabilities; does not supply unrestricted cross-app remote input.

Design decision: reuse installed dependencies and deterministic ranking. No model call for view filters, consent checks, progress calculation, or status. Remote mutating requests must never be automatically retried. Session expiry and stop must block subsequent actions even if a model request is still in flight.
