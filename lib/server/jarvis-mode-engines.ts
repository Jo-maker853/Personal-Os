import "server-only";

// ---------------------------------------------------------------------------
// J.A.R.V.I.S. mode engines — each Voice Stage mode runs a DIFFERENT backend
// pipeline, not just a different persona:
//
//   general        → Journal Engine        (standard pipeline + memory recall)
//   deep_work      → Deep Work Engine      (frame → research → draft → refine
//                                            → save to Documents/Jarvis)
//   creative       → Creative Studio       (ideate → draft → polish → optional
//                                            file delivery)
//   system_control → Actuation Engine      (deterministic-first, incl. phone)
//   learning       → Skill Engine          (standard pipeline + taught skills)
//   quick_actions  → Fast Path Engine      (deterministic only, then ONE terse
//                                            model sentence — no tool loop)
//
// Deterministic fast paths always run first for every mode (shared pipeline in
// jarvis-agent.ts); these engines take over the agentic stage instead of the
// generic tool loop.
// ---------------------------------------------------------------------------

import type { JarvisEvent, ToolResult } from "@/lib/jarvis-types";
import { executeSaveDocument } from "@/lib/server/jarvis-tools";

export type ModeEngineContext = {
  emit: (event: JarvisEvent) => void;
  objective: string;
  /** Streaming model completion bound to the configured provider. */
  complete: (prompt: string, maxOutputTokens: number) => Promise<string>;
  /** The agent's full tool dispatch (includes the device lock). */
  dispatch: (tool: string, args: Record<string, unknown>) => Promise<ToolResult>;
};

export type ModeEngineResult =
  | { handled: true; finalText: string; steps: number; cancelled: boolean }
  | { handled: false };

const PERSONA =
  "You are J.A.R.V.I.S., an eloquent, precise AI assistant with dry British wit who addresses the user as \"Sir\".";

/** Extract the first JSON object from a model reply (fenced or bare). */
function parseJsonBlock(text: string): Record<string, unknown> | null {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced ? fenced[1] : text).trim();
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function emitPhase(ctx: ModeEngineContext, plan: string[], detail: string) {
  ctx.emit({ type: "analysis", domain: "research", intent: detail, plan });
}

// ---------------------------------------------------------------------------
// Deep Work Engine — deliberate, five-phase, file-delivering.
// ---------------------------------------------------------------------------

const RESEARCH_TOOLS = [
  "- research_papers {query} — academic & arXiv search",
  "- analyze_web_page {url, instruction} — read a specific page",
  "- get_industry_news {topic} — curated industry sweep",
  "- get_daily_brief {} — the operator's daily briefing",
  "- get_system_status {} — live PC telemetry",
  "- start_background_job {query} — launch an autonomous research job",
].join("\n");

async function runResearchPhase(ctx: ModeEngineContext, title: string, queries: string[]): Promise<string> {
  const findings: string[] = [];
  const maxResearchSteps = 3;
  for (let i = 0; i < maxResearchSteps; i++) {
    const ask = await ctx.complete(
      `${PERSONA}
DEEP WORK ENGINE — research phase ${i + 1} for the objective "${title}".
${queries.length ? `Planned research queries: ${queries.join("; ")}.` : ""}
${findings.length ? `Evidence gathered so far:\n${findings.join("\n").slice(0, 3000)}` : "No evidence gathered yet."}

Available research tools:
${RESEARCH_TOOLS}

Respond ONLY with a JSON tool call for the single most valuable next lookup:
{"tool":"tool_name","arguments":{...}}
If the evidence is already sufficient to write the report, reply with exactly: RESEARCH DONE`,
      400,
    );
    const trimmed = ask.trim();
    if (/^RESEARCH DONE$/i.test(trimmed)) break;
    const call = parseJsonBlock(trimmed);
    if (!call || typeof call.tool !== "string") break;
    ctx.emit({ type: "tool_start", tool: call.tool, label: `Research ${i + 1}/${maxResearchSteps}: ${call.tool}…` });
    let result: ToolResult;
    try {
      result = await ctx.dispatch(call.tool, (call.arguments && typeof call.arguments === "object") ? call.arguments as Record<string, unknown> : {});
    } catch {
      break;
    }
    findings.push(`[${call.tool}] ${JSON.stringify(result.data ?? result.error ?? {}).slice(0, 1400)}`);
    ctx.emit({ type: "tool_result", tool: call.tool, result });
  }
  return findings.join("\n").slice(0, 6000) || "No external evidence was gathered — reason from first principles and say so in the sources section.";
}

export async function runDeepWorkPipeline(ctx: ModeEngineContext): Promise<ModeEngineResult> {
  const plan = ["Frame the objective", "Gather evidence", "Draft the full report", "Refine and verify", "Save to Documents/Jarvis"];
  emitPhase(ctx, plan, "Deep Work — framing the objective");

  // Phase 1 — FRAME: turn the request into a title, outline and queries.
  let title = ctx.objective.slice(0, 80);
  let outline: string[] = [];
  let queries: string[] = [];
  try {
    const frameRaw = await ctx.complete(
      `${PERSONA}
DEEP WORK ENGINE — framing phase. Break the operator's objective into a writing plan.
Objective: ${ctx.objective}

Respond ONLY with JSON:
{"title":"short document title","outline":["section 1","section 2","..."],"researchQueries":["query 1","query 2"]}`,
      500,
    );
    const frame = parseJsonBlock(frameRaw);
    if (frame) {
      if (typeof frame.title === "string" && frame.title.trim()) title = frame.title.trim().slice(0, 90);
      if (Array.isArray(frame.outline)) outline = frame.outline.filter((s): s is string => typeof s === "string").slice(0, 10);
      if (Array.isArray(frame.researchQueries)) queries = frame.researchQueries.filter((s): s is string => typeof s === "string").slice(0, 4);
    }
  } catch {
    // Framing is an optimization — the pipeline continues with defaults.
  }

  // Phase 2 — RESEARCH: bounded tool loop over the evidence sources.
  emitPhase(ctx, plan, "Deep Work — gathering evidence");
  let findings = "";
  try {
    findings = await runResearchPhase(ctx, title, queries);
  } catch {
    findings = "Research tooling was unavailable — reason from internal knowledge and flag the uncertainty.";
  }

  // Phase 3 — DRAFT.
  emitPhase(ctx, plan, "Deep Work — composing the full draft");
  let draft = "";
  try {
    draft = await ctx.complete(
      `${PERSONA}
DEEP WORK ENGINE — drafting phase. Write the complete report "${title}" as clean Markdown.
Objective: ${ctx.objective}
${outline.length ? `Required outline:\n${outline.map((s) => `- ${s}`).join("\n")}` : ""}
Evidence gathered:
${findings}

Rules: start with a one-paragraph executive summary, use ## section headings, be specific and quantitative where the evidence allows, cite the sources you actually used in a final "Sources" section, and never fabricate data. Output ONLY the report Markdown.`,
      2600,
    );
  } catch {
    return { handled: false };
  }
  if (!draft.trim()) return { handled: false };

  // Phase 4 — REFINE: a critic pass over its own draft.
  emitPhase(ctx, plan, "Deep Work — refining and verifying");
  let finalDoc = draft.trim();
  try {
    const refined = await ctx.complete(
      `${PERSONA}
DEEP WORK ENGINE — refinement phase. You are reviewing your own draft of "${title}".
Check: unsupported claims (cut or hedge them), structural flow, factual consistency with the evidence below, and markdown formatting. Then output the IMPROVED final version.
Draft:
${draft.trim().slice(0, 9000)}

Evidence:
${findings.slice(0, 2500)}

Output ONLY the improved final Markdown.`,
      2600,
    );
    if (refined.trim()) finalDoc = refined.trim();
  } catch {
    // Refinement is an enhancement — the draft is already usable.
  }

  // Phase 5 — SAVE to the operator's Documents/Jarvis vault.
  emitPhase(ctx, plan, "Deep Work — saving the report to your files");
  let saveNote = "";
  try {
    const saved = await executeSaveDocument({ title, content: finalDoc, kind: "deep-work" });
    ctx.emit({ type: "tool_start", tool: "save_document", label: "Saving the report to your files…" });
    ctx.emit({ type: "tool_result", tool: "save_document", result: saved });
    if (saved.ok) {
      const d = saved.data as { path?: string; words?: number };
      saveNote = `\n\nArtifact: ${d.path}${d.words ? ` (${d.words} words)` : ""}`;
    } else {
      saveNote = `\n\nI could not write the file (${
        (saved.error as { message?: string } | undefined)?.message || "unknown error"
      }) — the full report is right here instead:\n\n${finalDoc}`;
    }
  } catch {
    saveNote = `\n\nThe report could not be saved to disk — full text:\n\n${finalDoc}`;
  }

  const essence = finalDoc.replace(/[#*_`>]/g, "").split("\n").map((l) => l.trim()).filter(Boolean)[1]
    || finalDoc.replace(/[#*_`>]/g, "").split("\n").map((l) => l.trim()).filter(Boolean)[0]
    || title;
  const finalText = `Deep work complete, Sir. "${title}" is drafted, refined and saved to your files.${saveNote}\n\nOpening line: ${String(essence).slice(0, 240)}`;
  return { handled: true, finalText, steps: 4, cancelled: false };
}

// ---------------------------------------------------------------------------
// Creative Studio Engine — ideate → draft → polish, optional file delivery.
// ---------------------------------------------------------------------------

export async function runCreativePipeline(ctx: ModeEngineContext): Promise<ModeEngineResult> {
  const plan = ["Ideate directions", "Draft the strongest", "Polish the final", "Deliver"];
  ctx.emit({ type: "analysis", domain: "creative", intent: "Creative Studio — ideating directions", plan });

  const wantsFile = /\b(save|file|document|vault|to\s+my\s+(?:files|documents))\b/i.test(ctx.objective);

  // Phase 1 — IDEATE.
  let directions = "";
  try {
    directions = await ctx.complete(
      `${PERSONA}
CREATIVE STUDIO — ideation phase. Brief: ${ctx.objective}
Produce 3 sharply different directions (angle, tone, structure) in 2 lines each. Then mark the strongest with "BEST:".
Output plain text only.`,
      500,
    );
  } catch {
    return { handled: false };
  }

  // Phase 2 — DRAFT.
  ctx.emit({ type: "analysis", domain: "creative", intent: "Creative Studio — drafting the strongest direction", plan });
  let draft = "";
  try {
    draft = await ctx.complete(
      `${PERSONA}
CREATIVE STUDIO — drafting phase. Brief: ${ctx.objective}
Direction options considered:
${directions}

Write the full creative work following the "BEST:" direction. Prioritize voice, rhythm and vivid detail. Output ONLY the finished work.`,
      2400,
    );
  } catch {
    return { handled: false };
  }
  if (!draft.trim()) return { handled: false };

  // Phase 3 — POLISH.
  ctx.emit({ type: "analysis", domain: "creative", intent: "Creative Studio — polishing", plan });
  let finalWork = draft.trim();
  try {
    const polished = await ctx.complete(
      `${PERSONA}
CREATIVE STUDIO — polish phase. Tighten this piece: cut every weak line, sharpen the ending, keep the voice. Output ONLY the polished final.

${draft.trim().slice(0, 8000)}`,
      2400,
    );
    if (polished.trim()) finalWork = polished.trim();
  } catch {
    // The draft stands if polishing fails.
  }

  // Phase 4 — DELIVER (file when asked, chat always).
  let fileNote = "";
  if (wantsFile) {
    ctx.emit({ type: "analysis", domain: "creative", intent: "Creative Studio — saving to your files", plan });
    try {
      const title = ctx.objective.replace(/^(?:write|draft|compose|create|make)\s+/i, "").replace(/\s+and\s+save\s+.*$/i, "").slice(0, 80) || "Creative Work";
      const saved = await executeSaveDocument({ title, content: finalWork, kind: "creative" });
      ctx.emit({ type: "tool_start", tool: "save_document", label: "Saving the work to your files…" });
      ctx.emit({ type: "tool_result", tool: "save_document", result: saved });
      if (saved.ok) fileNote = `\n\nSaved to ${(saved.data as { path?: string }).path}`;
    } catch {
      fileNote = "\n\n(File saving was unavailable — the work is above.)";
    }
  }

  return { handled: true, finalText: `${finalWork}${fileNote}`, steps: 3, cancelled: false };
}

// ---------------------------------------------------------------------------
// Fast Path Engine (quick_actions) — deterministic paths already ran; instead
// of a tool loop, spend ONE short model turn and stop.
// ---------------------------------------------------------------------------

export async function runQuickAnswer(ctx: ModeEngineContext): Promise<Extract<ModeEngineResult, { handled: true }>> {
  try {
    const answer = await ctx.complete(
      `${PERSONA}
QUICK ACTIONS mode: no tools are available in this mode. Answer the operator's message in ONE short sentence (max 30 words). If it needs real device action or research, say which mode to switch to.
Message: ${ctx.objective}`,
      220,
    );
    const text = answer.trim();
    if (text) return { handled: true, finalText: text, steps: 1, cancelled: false };
  } catch {
    // Fall through to the canned line.
  }
  return {
    handled: true,
    finalText: "That one needs more than a quick action, Sir — switch to General or Deep Work and I'll take it on properly.",
    steps: 0,
    cancelled: false,
  };
}
