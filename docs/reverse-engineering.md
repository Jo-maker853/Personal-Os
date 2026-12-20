# Reverse Lab — Evidence-led Reverse Engineering in Agentic OS

## What REA is, and why it matters here

**REA ("Reverse Engineer Anything")** is an MIT-licensed MCP server + CLI toolkit (featured on
InfoQ, October 2026) that gives AI coding agents real reverse-engineering powers: opening
binaries, analyzing functions, reading disassembly and pseudocode, tracing call graphs and
cross-references, capturing runtime scenarios, and comparing artifacts — all through an
evidence ledger where every conclusion cites an exact observation and every gap is recorded as
an explicit **residual unknown**. Nothing is ever silently guessed; "unknown" never means "passed".

The 2026 agent-OS landscape (agent stacks like Agent S3 operating Ghidra/IDA directly, MCP as
the standard plumbing between agents and disassemblers, supply-chain auditing of closed-source
apps) shows where this converges: an agent operating system that can *look inside* artifacts,
not just run them.

**Agentic OS now has a native, local-first version of that discipline** — the Reverse Lab —
without external dependencies or uploads.

## What the Reverse Lab does today

Every analysis run (point the workbench at any absolute local path) is deterministic and
bounded, and produces the REA-shaped result: **records → findings → residual unknowns**.

| Capability | Detail |
|---|---|
| Format classification | PE, ELF, Mach-O (thin + universal), ZIP family (ZIP/JAR/APK/HAP/IPA), WASM, DEX, Java class, EVM bytecode, PDF, PNG/JPEG/GIF, GZIP, SQLite, scripts, text |
| Identity | SHA-256 over the full artifact, exact size, sampled Shannon entropy |
| Structure | PE COFF/optional headers, mitigation bits (ASLR/DEP), section table; ELF64/32 headers; Mach-O headers; ZIP central-directory entries; WASM section walk |
| Literals | Printable-run extraction from first/middle/last 1 MiB samples, URL/path classification, endpoint lists for scripts |
| Security findings | Writable+executable sections, disabled ASLR/DEP, packer section names, high-entropy payload, `eval`/`new Function`, hardcoded credential patterns (`sk-`, `AKIA`, `ghp_`, PEM keys) |
| Honesty guarantees | Every un-decoded region (PE overlay, DEX bodies, per-slice load commands, EOF containers, ZIP64, packed content) is returned as an explicit unknown with severity — partial coverage is never presented as complete |

### Where it lives

- `lib/reverse-engineering-types.ts` — shared evidence types
- `lib/server/reverse-engineering-engine.ts` — the deterministic analyzer (pure Node, zero deps)
- `lib/server/reverse-engineering-compare.ts` — REA-style differential comparison of two analyses
- `lib/server/reverse-engineering-store.ts` — SQLite persistence (`reverse_engineering_tasks` in `control-center.sqlite`)
- `app/api/reverse-engineering/` + `[id]/` + `compare/` — REST surface
- `components/reverse-workbench.tsx` — the "Reverse Lab" panel (sidebar tab + `/reverse` route)

### JARVIS + MCP integration

The Reverse Lab is a first-class JARVIS power, not just a panel:

- **`triage_artifact {path}`** (tool 74) — chat commands like *"check C:\Downloads\setup.exe before you run it"* run static triage and report format, hash, entropy, findings and residual unknowns back into the conversation. Wired through the shared `executeToolCall` dispatch, so chat, taught tasks and background jobs all have it.
- **`compare_artifacts {leftId|leftPath, rightId|rightPath}`** (tool 75) — differential comparison of two artifacts with a prose summary for chat.
- **Crew access** — `triage_artifact` and `compare_artifacts` are in the `research` capability set, so AEGIS-7-style cybersecurity subagents can use them.
- **MCP bridge** — external MCP clients (IDEs, agent runtimes, the REA toolkit itself) can call `reverse_triage` and `reverse_compare` over the existing JSON-RPC bridge at `POST /api/mcp`. Result-firewall rules apply on every surface: chat and MCP receive identity, summary, findings and unknowns — never the full literal inventory.

### API

```
GET    /api/reverse-engineering?limit=20     → { ok, tasks[] }
POST   /api/reverse-engineering              → { path: "C:\\abs\\path.exe" } → 201 { ok, task }
GET    /api/reverse-engineering/:id          → { ok, task }
POST   /api/reverse-engineering/:id          → re-run analysis on the stored path
DELETE /api/reverse-engineering/:id          → remove the task
POST   /api/reverse-engineering/compare      → { leftId, rightId } → { ok, comparison }
```

Security follows the OS ladder: mutations require same-origin (the shared
`sameOriginMutationGuard`), remote peers are gated by the proxy's remote-session check, request
bodies are capped at 4 KiB, and only regular files up to 64 MiB are accepted. Analysis is
read-only — nothing is executed, and the target file is never modified.

## Why this discipline makes the whole OS stronger

1. **Supply-chain auditing on-device.** Before the computer-use agent touches a downloaded
   binary or the skills store imports a script, Reverse Lab triage can flag W+X sections,
   missing mitigations, packers, and embedded credentials.
2. **Evidence-led missions.** Mission debriefs can cite analysis records by SHA-256 instead of
   prose claims, matching the kernel's checksummed governance ledger.
3. **Honest partials.** Because unknowns are first-class, a "partial" verdict tells Jarvis (and
   the operator) exactly which deeper probe is needed next.

## Roadmap to the next level

Grounded in the current agent-security landscape (MCP-based tool transport, agents operating
Ghidra/IDA, dynamic instrumentation). Items 1–4 of the original plan are shipped:

1. ~~**MCP bridge exposure**~~ — shipped: `reverse_triage` + `reverse_compare` on `/api/mcp`.
2. **Deep-provider adapters** — optional Ghidra headless / objdump / WABT adapters behind the
   same evidence contract, following REA's provider pattern (records stay canonical, provider
   output is provenance).
3. ~~**Differential comparison**~~ — shipped: `compareReverseTasks`, `/compare` API, workbench UI, and the `compare_artifacts` JARVIS tool.
4. **Dynamic observation** — pair static triage with the OS's existing process/control plane:
   capture a process scenario (terminal, filesystem, exit) and reconcile it against static
   records, REA-style.
5. ~~**Jarvis integration**~~ — shipped: `triage_artifact` (tool 74) and `compare_artifacts` (tool 75) in the chat dispatch table, tool catalog, crew capabilities, and result renderer.
6. **Teach-by-demonstration seam** — feed flagged scripts from `src/runtime/tbd` recordings
   into triage before a compiled skill is allowed to execute.

*Sources: REA coverage on InfoQ (Oct 2026); 2026 computer-use agent comparisons (OSWorld
leaderboards); agent-operated Ghidra/IDA research (T. Blazytko, 2026).*
