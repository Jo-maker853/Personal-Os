#!/usr/bin/env node
// Local terminal handoff. The running app owns execution after this command exits.
const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(name); return i < 0 ? fallback : args[i + 1]; };
const base = new URL(process.env.AGENTIC_OS_URL || "http://127.0.0.1:3000");
if (!["127.0.0.1", "localhost", "[::1]"].includes(base.hostname)) throw new Error("Use the local app server for terminal handoff.");
const headers = { "Content-Type": "application/json", Origin: base.origin };
async function request(path, body) {
  const response = await fetch(new URL(path, base), { method: body ? "POST" : "GET", headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(body ? 150_000 : 15_000) });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || `Request failed (${response.status}).`);
  return { payload, response };
}
try {
  if (!args.length || args.includes("--help")) {
    console.log('Start: node scripts/deep-work.mjs "Research AI and save a report" --minutes 240 --focus research\nDesktop: add --desktop to explicitly delegate mouse, keyboard and script execution.\nInspect: node scripts/deep-work.mjs --status MISSION_ID\nControl: --pause MISSION_ID | --cancel MISSION_ID | --resume MISSION_ID [--desktop] [--answer "guidance"]\nKeep the computer and app server running. Progress remains available in Deep Work.');
  } else {
    if (args.includes("--desktop")) {
      const { payload, response } = await request("/api/control/session", { action: "start", deviceId: "host", scope: "control", consent: true });
      headers.Cookie = response.headers.getSetCookie().map(cookie => cookie.split(";")[0]).join("; ");
      headers["x-control-csrf"] = payload.csrf;
    }
    const action = ["status", "pause", "cancel", "resume"].find(name => args.includes(`--${name}`));
    if (action) {
      const id = option(`--${action}`);
      if (!id || !/^dwm_[a-z0-9_]+$/i.test(id)) throw new Error("Provide a valid mission ID.");
      const path = `/api/jarvis/deep-work/${encodeURIComponent(id)}`;
      const { payload } = await request(path, action === "status" ? undefined : { action: option("--answer") ? "answer" : action, answer: option("--answer"), desktopControl: args.includes("--desktop") });
      console.log(JSON.stringify(payload, null, 2));
    } else {
      if (!args[0] || args[0].startsWith("--")) throw new Error("Provide a quoted mission objective first.");
      const { payload } = await request("/api/jarvis/deep-work", { objective: args[0], source: "work", focus: option("--focus", "auto"), budgetMinutes: Number(option("--minutes", "240")), desktopControl: args.includes("--desktop") });
      console.log(`Mission ${payload.mission.id}: ${payload.mission.status}\n${payload.stages.map((stage, i) => `${i + 1}. ${stage.agent}: ${stage.title}`).join("\n")}\nOpen Deep Work in Jarvis, Voice, Computer Use or Work for live progress.`);
    }
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
