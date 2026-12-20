/**
 * Shared (client-safe) types for the Reverse Engineering Workbench.
 *
 * The workbench mirrors the evidence discipline of the REA ("Reverse Engineer
 * Anything") toolkit: every analysis produces exact records, derived findings,
 * and explicit residual unknowns — unknown never means passed.
 */

export type ArtifactFormat =
  | "pe"
  | "elf"
  | "macho"
  | "macho-fat"
  | "zip"
  | "apk"
  | "jar"
  | "hap"
  | "ipa"
  | "wasm"
  | "pdf"
  | "png"
  | "jpeg"
  | "gif"
  | "gzip"
  | "sqlite"
  | "dex"
  | "java-class"
  | "evm-bytecode"
  | "javascript"
  | "text"
  | "unknown";

export type ReverseRecordKind =
  | "digest"
  | "header"
  | "section"
  | "entry"
  | "strings"
  | "structure"
  | "entropy"
  | "source";

export type ReverseEvidenceRecord = {
  kind: ReverseRecordKind;
  label: string;
  detail: Record<string, string | number | boolean | null>;
  confidence: "observed" | "derived" | "inferred";
};

export type ReverseFinding = {
  id: string;
  severity: "info" | "low" | "medium" | "high";
  title: string;
  detail: string;
};

export type ReverseUnknown = {
  question: string;
  severity: "low" | "medium" | "high";
};

export type ReverseTaskStatus = "completed" | "partial" | "failed";

export type ReverseTask = {
  id: string;
  path: string;
  fileName: string;
  format: ArtifactFormat;
  formatLabel: string;
  sizeBytes: number;
  sha256: string;
  entropy: number;
  status: ReverseTaskStatus;
  summary: string;
  records: ReverseEvidenceRecord[];
  findings: ReverseFinding[];
  unknowns: ReverseUnknown[];
  durationMs: number;
  error?: string;
  createdAt: string;
  updatedAt: string;
};

export const MAX_ANALYZE_BYTES = 64 * 1024 * 1024;

/** REA-style differential comparison of two analyzed artifacts. */
export type ReverseDelta = {
  added: string[];
  removed: string[];
  unchangedCount: number;
};

export type ReverseComparison = {
  left: { id: string; fileName: string; sha256: string; format: ArtifactFormat; sizeBytes: number };
  right: { id: string; fileName: string; sha256: string; format: ArtifactFormat; sizeBytes: number };
  identicalBytes: boolean;
  sizeDeltaBytes: number;
  formatChanged: boolean;
  sections: ReverseDelta;
  strings: ReverseDelta;
  endpoints: ReverseDelta;
  findings: {
    leftOnly: Array<{ severity: string; title: string }>;
    rightOnly: Array<{ severity: string; title: string }>;
    shared: number;
  };
  summary: string;
};
