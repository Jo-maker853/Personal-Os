# Agentic OS

<p align="center">
  <img src="docs/images/agentic-os-live.png" alt="Agentic OS Live Dashboard" width="100%" />
</p>

<p align="center">
  <strong>Local-first autonomous operating dashboard, executive agent runtime, and desktop control plane.</strong><br />
  Built with Next.js 16 (App Router), React 19, TypeScript, and SQLite. Zero telemetry. Loopback-protected by default.
</p>

<p align="center">
  <a href="#quickstart"><img src="https://img.shields.io/badge/Quick%20Start-npm%20run%20launch-10b981" alt="Quick Start" /></a>
  <a href="#features"><img src="https://img.shields.io/badge/Modules-12%20Workspaces-0ea5e9" alt="Modules" /></a>
  <a href="#security-architecture"><img src="https://img.shields.io/badge/Security-Loopback%20%7C%20Signed%20Sessions-3b82f6" alt="Security" /></a>
  <a href="#ai-providers"><img src="https://img.shields.io/badge/AI-Local%20%26%20Cloud%20Providers-8b5cf6" alt="AI Providers" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-22c55e" alt="MIT License" /></a>
</p>

---

## Quickstart

**Prerequisites:** Node.js `>= 22.0.0` and npm.

```bash
git clone https://github.com/thebaigsahab-rgb/Agentic-Oss.git
cd Agentic-Oss
npm run launch
```

`npm run launch` handles the full startup sequence:
1. Installs locked dependencies when needed.
2. Initializes and verifies the local SQLite database and data directory.
3. Builds the production bundle if source files changed.
4. Starts the custom Next.js server on `http://127.0.0.1:3000` (with real TCP peer-address enforcement via `server.mjs`).
5. Opens your default browser to the dashboard.

---

## Features

Agentic OS ships with 12 integrated workspace routes and a hardened local API layer:

| Workspace | Route | Capabilities |
| :--- | :--- | :--- |
| **Daily Brief** | `/` | Unified executive snapshot across Industry, Mentions, and Newsletters with concise reading modes and live collector status. |
| **Work OS** | `/work` | Local tasks, reminders, workspace planning, and rubric-driven execution views. |
| **Operations Centre** | `/operations` | Durable event store, human-in-the-loop approval queue, automation runs, memory inspector, ingress routing, and emergency panic controls. |
| **J.A.R.V.I.S.** | `/jarvis` | Executive AI assistant with voice stage (`node-edge-tts`), persistent task engine, multi-agent crew dispatch, taught tasks, web analysis, and streaming Deep Work sessions. |
| **Computer Use** | `/computer-use` | Sandboxed desktop automation, UIA observation/action settling, Task-by-Demonstration (TBD) skill recording & compilation, mission recovery, and approval-gated actuation. |
| **Reverse Engineering** | `/reverse` | Local artifact inspection workbench with static analysis reports, comparison diffs, and MCP bridge integration. |
| **Expense Intelligence** | `/expenses` | Automated SMS/receipt/WhatsApp expense parsing (PKR/USD, FinTech formats), inbound-credit discrimination, SHA-256 deduplication, injection defense, and spend analytics. |
| **Intelligence** | `/intelligence` | Industry radar, XML sitemap/RSS collectors, strict brand mention verification, and audience analytics across social platforms. |
| **Remote Control** | `/remote` | Phone Link pairing via permanent LAN URL + QR code + rotating PIN, plus optional Cloudflare Quick Tunnel with single-use cryptographic bootstrap tokens. |
| **Missions** | `/missions` | Multi-step mission orchestration, live status monitoring, and verification artifacts. |
| **Codex Studio** | `/codex` | Integrated workspace and repository exploration interface. |
| **Media Hub** | `/media` | Local media library, newsletter extraction output, and briefing assets. |

### Upgraded Runtime Subsystems

- **Kernel Governance & Status (`/api/kernel/status`, `/api/kernel/governance`)**: Unified read-only kernel pulse covering collaboration mode, lockdown state, active missions, unexpired capability grants, memory/evidence counts, and watchdog status.
- **Runtime Governor & Action Settler**: Bounded execution leases, desktop actuation fencing, action deduplication, and post-action verification.
- **MCP Bridge (`/api/mcp`)**: Extensible local Model Context Protocol bridge for tool discovery and execution.
- **Deep Work Engine (`/api/jarvis/deep-work`)**: Long-horizon streaming execution engine with policy enforcement, CLI access (`npm run deepwork`), and persisted state.
- **Cloudflare Quick Tunnel Supervisor (`/api/tunnel/*`)**: Managed child-process lifecycle, stale PID recovery, doctor diagnostics (`/api/tunnel/doctor`), and signed remote-session cookies that revoke on stop.
- **Theme Registry**: Multiple built-in HUD themes including the Obsidian dark theme shown above.

---

## AI Providers

Run completely offline with local runtimes or connect cloud providers via `.env.local` or Settings:

| Provider | Mode | Configuration |
| :--- | :--- | :--- |
| **Ollama** | Local (private) | Run `ollama serve` on `http://127.0.0.1:11434` |
| **LM Studio** | Local (private) | Run local server on `http://127.0.0.1:1234` |
| **OpenAI** | Cloud | `OPENAI_API_KEY` |
| **Anthropic** | Cloud | `ANTHROPIC_API_KEY` |
| **Google Gemini** | Cloud | `GEMINI_API_KEY` |
| **xAI (Grok)** | Cloud | `XAI_API_KEY` |
| **Groq** | Cloud | `GROQ_API_KEY` |
| **NVIDIA** | Cloud | `NVIDIA_API_KEY` |

Copy `.env.example` to `.env.local` to configure optional environment variables. Never commit `.env` or `.env.local`.

---

## CLI Commands

| Command | Description |
| :--- | :--- |
| `npm run launch` | Production setup, build (if needed), start, and open browser |
| `npm run launch -- --no-open` | Launch server without opening a browser window |
| `npm run launch -- --port=3001` | Launch on a custom local port |
| `npm run dev` | Start custom server (`server.mjs --dev`) with Next.js dev mode |
| `npm run build` | Build production Next.js bundle |
| `npm start` | Start production custom server (`node server.mjs`) |
| `npm run doctor` | Verify Node runtime, local data directory, SQLite, and build health |
| `npm run backup` | Create a timestamped backup of local data and settings |
| `npm run deepwork` | Interact with the Deep Work engine from the command line |
| `npm run lint` | Run ESLint across the repository |
| `npm test` | Run automated unit, security, runtime, and briefing test suites |
| `npm run check` | Run lint, tests, and production build |
| `npm run smoke` | Run isolated sandbox launcher and endpoint smoke checks |

To stop a running server, press `Ctrl + C` in the terminal running Agentic OS.

---

## Security Architecture

- **Socket-Verified Loopback Boundary**: `server.mjs` overwrites `x-agentic-peer-address` from the underlying TCP socket on every HTTP and WebSocket upgrade request before Next.js sees it, preventing spoofed `Host` or `X-Forwarded-For` header bypasses.
- **Explicit Remote Pairing**: Phone Link and Cloudflare Quick Tunnel routes issue single-use bootstrap tokens and signed session cookies. Tunnel management endpoints remain restricted to loopback or authenticated admin sessions.
- **Fail-Closed Controls**: Emergency lockdown state, desktop actuation leases, and approval gates stop automated actions when policy or state is ambiguous.
- **Safe Data Boundaries**: Path normalization blocks access to `.env*`, `.git/`, keys, and certificates. API responses redact secrets and never expose raw credentials.
- **Local-First Storage**: Operational state is persisted locally on your machine in SQLite and owner-scoped data directories (`%LOCALAPPDATA%` on Windows, `~/Library/Application Support` on macOS, `~/.local/share` on Linux).

See [SECURITY.md](SECURITY.md) for the full local security model and vulnerability reporting guidance.

---

## Verification

```bash
npm run setup
npx tsc --noEmit
npm test
npm run build
```

For architectural and subsystem documentation, see `docs/`.

---

## Contributing

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.

## License

Licensed under the [MIT License](LICENSE).
