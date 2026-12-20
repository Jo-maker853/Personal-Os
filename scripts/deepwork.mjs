#!/usr/bin/env node
// ---------------------------------------------------------------------------
// Deep Work one-liner — the walk-away trigger.
//
//   npm run deepwork -- "research on-device AI and save a full report"
//   npm run deepwork -- "organize my Downloads" --budget 120
//   npm run deepwork -- "crunch the sales data" --focus analysis
//
// Creates a Deep Work mission on the local Agentic OS server, then streams
// live specialist progress into this terminal until the mission finishes.
// Leaving with Ctrl+C never stops the mission — it keeps running on the
// server and stays resumable from the Work page → Deep work.
// ---------------------------------------------------------------------------

import { setTimeout as sleep } from "node:timers/promises";

const argv = process.argv.slice(2);
const positional = [];
let budgetMinutes;
let focus;
let baseUrl = process.env.AGENTIC_OS_URL || "http://127.0.0.1:3000";
let watch = true;

for (let i = 0; i < argv.length; i++) {
  const arg = argv[i];
  if (arg === "--budget" || arg === "-b") budgetMinutes = Number(argv[++i]);
  else if (arg === "--focus" || arg === "-f") focus = argv[++i];
  else if (arg === "--url" || arg === "-u") baseUrl = argv[++i];
  else if (arg === "--no-watch") watch = false;
  else if (arg === "--help" || arg === "-h") { printUsage(); process.exit(0); }
  else positional.push(arg);
}

const objective = positional.join(" ").trim();
if (!objective) {
  printUsage();
  process.exit(1);
}
const VALID_FOCUS = ["auto", "research", "journalism", "software", "desktop", "analysis"];
if (focus && !VALID_FOCUS.includes(focus)) {
  console.error(`Unknown focus "${focus}". Valid: ${VALID_FOCUS.join(", ")}`);
  process.exit(1);
}
if (budgetMinutes !== undefined && (!Number.isInteger(budgetMinutes) || budgetMinutes < 15 || budgetMinutes > 480)) {
  console.error("Budget must be an integer from 15 to 480 minutes.");
  process.exit(1);
}

const AGENT_TAGS = {
  researcher: "SCOUT", journalist: "PRESS", engineer: "FORGE",
  operator: "HANDS", analyst: "LEDGER", synthesist: "DEBRIEF",
};

function printUsage() {
  console.log(`Deep Work — hand a long task to your J.A.R.V.I.S. specialists and walk away.

Usage:
  npm run deepwork -- "<objective>" [options]

Options:
  --budget, -b <minutes>   Mission time budget, 15-480 (default 240)
  --focus,  -f <focus>     auto | research | journalism | software | desktop | analysis
  --url,    -u <base>      Server base URL (default http://127.0.0.1:3000)
  --no-watch               Create the mission and exit without streaming progress

Examples:
  npm run deepwork -- "research the state of on-device AI and save a sourced report"
  npm run deepwork -- "clean up my Downloads folder" --budget 90 --focus desktop
`);
}

async function createMission() {
  let response;
  try {
    response = await fetch(`${baseUrl}/api/jarvis/deep-work`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: baseUrl },
      body: JSON.stringify({
        objective,
        source: "tool",
        ...(focus ? { focus } : {}),
        ...(budgetMinutes !== undefined ? { budgetMinutes } : {}),
      }),
    });
  } catch {
    console.error(`Could not reach the Agentic OS server at ${baseUrl}.`);
    console.error("Start it first (npm run start, or npm run dev), then retry.");
    process.exit(1);
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.ok) {
    console.error(`Mission rejected (${response.status}): ${body.error || "unknown error"}`);
    process.exit(1);
  }
  return body;
}

function eventLine(event) {
  switch (event.type) {
    case "analysis": return `▸ ${event.intent || "Analyzing…"}`;
    case "tool_start": return `  · ${event.label || `${event.tool}…`}`;
    case "tool_result": {
      const result = event.result || {};
      if (result.ok === false) return `  ✗ ${result.error?.message || `${event.tool} failed`}`;
      return `  ✓ ${event.tool || "tool"} done`;
    }
    case "text_delta": return String(event.text || "");
    case "task_status": return `★ Mission ${event.status || ""}`;
    case "error": return `! ${event.message || ""}`;
    default: return "";
  }
}

async function watchMission(missionId) {
  let cursor = -1;
  while (true) {
    let response;
    try {
      response = await fetch(`${baseUrl}/api/jarvis/deep-work/${missionId}/stream?since=${cursor}`, {
        headers: { origin: baseUrl },
      });
    } catch {
      await sleep(3000);
      continue;
    }
    if (!response.ok || !response.body) {
      await sleep(3000);
      continue;
    }

    const decoder = new TextDecoder();
    let buffer = "";
    const reader = response.body.getReader();
    let closed = false;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let boundary;
        while ((boundary = buffer.indexOf("\n\n")) !== -1) {
          const frame = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          const lines = frame.split("\n");
          const isClose = lines.some((line) => line.startsWith("event: close"));
          for (const line of lines) {
            if (!line.startsWith("data: ")) continue;
            let row;
            try { row = JSON.parse(line.slice(6)); } catch { continue; }
            if (row.seq !== undefined && row.seq >= 0) cursor = Math.max(cursor, row.seq);
            if (row.seq === -1) continue; // heartbeat-style status echoes
            const line_ = eventLine(row.event || {});
            if (line_) console.log(line_);
          }
          if (isClose) { closed = true; }
        }
      }
    } catch {
      // Network hiccup — reconnect from the last seen cursor.
    }
    if (closed) return;
    await sleep(1500);
    // Confirm terminal state directly in case the stream ended without close.
    try {
      const check = await fetch(`${baseUrl}/api/jarvis/deep-work/${missionId}`, { headers: { origin: baseUrl } });
      const body = await check.json().catch(() => ({}));
      if (body.ok && ["completed", "failed", "cancelled"].includes(body.mission?.status)) {
        console.log(`★ Mission ${body.mission.status}`);
        return;
      }
    } catch { /* keep waiting */ }
  }
}

const detail = await createMission();
const mission = detail.mission;
console.log(`\nDeep Work mission accepted: ${mission.id}`);
console.log(`"${mission.title}" — ${detail.stages.length} specialist stages, ${mission.budgetMinutes}-minute budget.`);
for (const stage of detail.stages) {
  console.log(`  ${stage.parallel ? "∥" : " "} ${stage.idx + 1}. [${AGENT_TAGS[stage.agent] || stage.agent}] ${stage.title}`);
}
console.log("\nYou can walk away now. Progress:");
if (!watch) {
  console.log(`Track it at ${baseUrl}/work (Deep work view) or re-run with --no-watch omitted.`);
  process.exit(0);
}

let stopping = false;
process.on("SIGINT", () => {
  if (stopping) {
    console.log("\nMission keeps running on the server. Resume or review it on the Work page → Deep work.");
    process.exit(130);
  }
  stopping = true;
  console.log("\nDetaching from the live feed… (Ctrl+C again to stop watching; the mission continues either way)");
  process.exit(130);
});

await watchMission(mission.id);
console.log(`\nDone. Deliverables are listed above and saved under Documents/Jarvis. Mission board: ${baseUrl}/work → Deep work.`);
