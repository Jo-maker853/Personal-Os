import type { ActionExecutionResult, ComputerActionStep, MissionStatus } from "@/lib/computer-use-types";

export const READ_ONLY_MISSION_ACTIONS = new Set(["navigate", "extract_data", "wait_for"]);

type VerificationContext = { sourceUrl?: string; observedAfterMs?: number };

function comparableUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    // Mission goals and evidence are retained locally. Refuse signed links and
    // credential-bearing query strings rather than recording them in history.
    if ([...url.searchParams.keys()].some((key) => /(?:^|[_-])(token|secret|password|passwd|api[_-]?key|access[_-]?key|session|signature|sig|auth|code)(?:$|[_-])/i.test(key))) return null;
    url.hash = "";
    url.pathname = url.pathname.replace(/\/$/, "") || "/";
    return url.toString();
  } catch { return null; }
}

export function missionSourceUrl(goal: string): string | null {
  const match = goal.match(/https?:\/\/[^\s<>"']+/i);
  return match ? comparableUrl(match[0].replace(/[.,;!?)}\]]+$/, "")) : null;
}

function normalizedText(value: string): string {
  return value.toLocaleLowerCase().replace(/\s+/g, " ").trim();
}

export function verifyMissionAction(action: ComputerActionStep, result: ActionExecutionResult, context: VerificationContext = {}): { verified: boolean; reason: string } {
  if (!result.success) return { verified: false, reason: result.error || "Action failed. Inspect the checkpoint before retrying." };
  if (!READ_ONLY_MISSION_ACTIONS.has(action.action)) return { verified: false, reason: "A real executor with action approval and observed postconditions is required. Preview input is not verified work." };
  if (action.action === "wait_for") return { verified: true, reason: "Wait elapsed; no external outcome implied." };

  const screen = result.screenState;
  if (context.sourceUrl && comparableUrl(screen?.url || "") !== comparableUrl(context.sourceUrl)) {
    return { verified: false, reason: "Observed a different source from the requested URL." };
  }
  if (context.observedAfterMs !== undefined) {
    const capturedAt = Date.parse(screen?.capturedAt || "");
    if (!Number.isFinite(capturedAt) || capturedAt < context.observedAfterMs - 1000 || capturedAt > Date.now() + 1000) {
      return { verified: false, reason: "The source observation is missing or stale. Retry the checkpoint." };
    }
  }

  if (action.action === "navigate" && (!screen?.url || !screen.contentSnippet?.trim())) {
    return { verified: false, reason: "The source returned no readable content." };
  }
  if (action.action === "extract_data") {
    const output = result.output as { extractedCount?: number; items?: Array<string | { content?: string }>; sourceUrl?: string } | undefined;
    if (!output?.extractedCount || !output.items?.length) return { verified: false, reason: "No source content was extracted." };
    if (context.sourceUrl && comparableUrl(output.sourceUrl || "") !== comparableUrl(context.sourceUrl)) {
      return { verified: false, reason: "Extracted content came from a different source." };
    }
    if (action.expectedResult) {
      const evidence = normalizedText(output.items.map((item) => typeof item === "string" ? item : item.content || "").join(" "));
      if (!evidence.includes(normalizedText(action.expectedResult))) {
        return { verified: false, reason: `Expected text was not found in the fetched readable excerpt: ${action.expectedResult}` };
      }
    }
  } else if (action.expectedResult && !normalizedText(screen?.contentSnippet || "").includes(normalizedText(action.expectedResult))) {
    return { verified: false, reason: `Expected text was not found in the fetched readable excerpt: ${action.expectedResult}` };
  }
  return { verified: true, reason: "Requested source content was observed." };
}

export function missionTransition(status: MissionStatus, action: string): MissionStatus | null {
  if (action === "pause" && (status === "running" || status === "planning")) return "paused";
  if (action === "resume" && status === "paused") return "running";
  if (action === "cancel" && !["completed", "failed", "cancelled"].includes(status)) return "cancelled";
  return null;
}
