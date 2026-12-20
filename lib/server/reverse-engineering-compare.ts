import "server-only";

import type {
  ReverseComparison,
  ReverseDelta,
  ReverseTask,
} from "@/lib/reverse-engineering-types";

const MAX_DELTA_ITEMS = 40;

function diffLabels(leftLabels: string[], rightLabels: string[]): ReverseDelta {
  const left = new Set(leftLabels);
  const right = new Set(rightLabels);
  let unchangedCount = 0;
  for (const label of left) {
    if (right.has(label)) unchangedCount += 1;
  }
  const bounded = (values: string[]) => {
    const unique = Array.from(new Set(values)).sort();
    return unique.length > MAX_DELTA_ITEMS
      ? [...unique.slice(0, MAX_DELTA_ITEMS), `+${unique.length - MAX_DELTA_ITEMS} more omitted`]
      : unique;
  };
  return {
    added: bounded(rightLabels.filter((label) => !left.has(label))),
    removed: bounded(leftLabels.filter((label) => !right.has(label))),
    unchangedCount,
  };
}

function endpointSet(task: ReverseTask): string[] {
  const record = task.records.find((item) => item.kind === "strings" && item.label === "Endpoint literals");
  if (record) {
    const sample = typeof record.detail.sample === "string" ? record.detail.sample : "";
    const fromRecord = sample ? sample.split("; ").filter(Boolean) : [];
    if (fromRecord.length > 0) return fromRecord;
  }
  return [];
}

function sectionLabels(task: ReverseTask): string[] {
  return task.records
    .filter((item) => item.kind === "section" || item.kind === "entry")
    .map((item) => item.label);
}

function stringSet(task: ReverseTask): string[] {
  // The stored record carries counts only; compare on what was retained.
  const record = task.records.find((item) => item.kind === "strings" && item.label === "Extracted literals");
  if (!record) return [];
  return [`count:${record.detail.count ?? 0}`, `urlLike:${record.detail.urlLike ?? 0}`, `pathLike:${record.detail.pathLike ?? 0}`];
}

/**
 * Deterministic REA-style comparison of two completed analysis tasks.
 * Identity is decided by SHA-256; structure and finding deltas cite records
 * that were actually retained. Coverage limits are preserved in the summary.
 */
export function compareReverseTasks(left: ReverseTask, right: ReverseTask): ReverseComparison {
  const identicalBytes = left.sha256 === right.sha256;
  const sections = diffLabels(sectionLabels(left), sectionLabels(right));
  const strings = diffLabels(stringSet(left), stringSet(right));
  const leftEndpoints = endpointSet(left);
  const rightEndpoints = endpointSet(right);
  const endpoints = diffLabels(leftEndpoints, rightEndpoints);

  const leftFindings = left.findings.map((finding) => `${finding.severity}:${finding.title}`);
  const rightFindings = right.findings.map((finding) => `${finding.severity}:${finding.title}`);
  const leftOnly = left.findings.filter((finding) => !rightFindings.includes(`${finding.severity}:${finding.title}`));
  const rightOnly = right.findings.filter((finding) => !leftFindings.includes(`${finding.severity}:${finding.title}`));
  const shared = left.findings.length - leftOnly.length;

  const parts: string[] = [];
  if (identicalBytes) {
    parts.push("Artifacts are byte-identical (same SHA-256).");
  } else {
    parts.push(
      `Different binaries: ${left.fileName} (${left.sha256.slice(0, 12)}…) vs ${right.fileName} (${right.sha256.slice(0, 12)}…), size delta ${right.sizeBytes - left.sizeBytes} bytes.`,
    );
  }
  if (left.format !== right.format) {
    parts.push(`Format changed: ${left.format} → ${right.format}.`);
  }
  if (sections.added.length || sections.removed.length) {
    parts.push(`${sections.added.length} structure item(s) added, ${sections.removed.length} removed.`);
  }
  if (endpoints.added.length || endpoints.removed.length) {
    parts.push(`${endpoints.added.length} endpoint(s) added, ${endpoints.removed.length} removed.`);
  }
  if (leftOnly.length || rightOnly.length) {
    parts.push(`${leftOnly.length} finding(s) only in the left artifact, ${rightOnly.length} only in the right; ${shared} shared.`);
  } else if (left.findings.length > 0) {
    parts.push(`${shared} finding(s) shared by both.`);
  }
  parts.push("Comparison covers retained records only; re-analyze both artifacts for fresh coverage.");

  return {
    left: { id: left.id, fileName: left.fileName, sha256: left.sha256, format: left.format, sizeBytes: left.sizeBytes },
    right: { id: right.id, fileName: right.fileName, sha256: right.sha256, format: right.format, sizeBytes: right.sizeBytes },
    identicalBytes,
    sizeDeltaBytes: right.sizeBytes - left.sizeBytes,
    formatChanged: left.format !== right.format,
    sections,
    strings,
    endpoints,
    findings: {
      leftOnly: leftOnly.map((finding) => ({ severity: finding.severity, title: finding.title })),
      rightOnly: rightOnly.map((finding) => ({ severity: finding.severity, title: finding.title })),
      shared,
    },
    summary: parts.join(" "),
  };
}
