"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Binary,
  CircleAlert,
  FileSearch,
  GitCompare,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { controlFetch } from "@/lib/control-fetch";
import type {
  ReverseComparison,
  ReverseEvidenceRecord,
  ReverseTask,
} from "@/lib/reverse-engineering-types";
import styles from "./reverse-workbench.module.css";

const SEVERITY_LABELS: Record<string, string> = {
  high: "High",
  medium: "Medium",
  low: "Low",
  info: "Info",
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

export function ReverseWorkbench() {
  const [tasks, setTasks] = useState<ReverseTask[]>([]);
  const [artifactPath, setArtifactPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [compareTargetId, setCompareTargetId] = useState("");
  const [comparison, setComparison] = useState<ReverseComparison | null>(null);
  const [comparing, setComparing] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/reverse-engineering?limit=50")
      .then((response) => response.json())
      .then((payload: { ok?: boolean; tasks?: ReverseTask[]; error?: string }) => {
        if (!active) return;
        if (payload.ok && payload.tasks) setTasks(payload.tasks);
        else setError(payload.error || "Failed to load analysis history.");
        setLoaded(true);
      })
      .catch(() => {
        if (!active) return;
        setError("Failed to reach the reverse-engineering service.");
        setLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const analyze = async () => {
    const trimmed = artifactPath.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await controlFetch("/api/reverse-engineering", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: trimmed }),
      });
      const payload = (await response.json()) as { ok?: boolean; task?: ReverseTask; error?: string };
      if (response.ok && payload.ok && payload.task) {
        setTasks((current) => [payload.task as ReverseTask, ...current]);
        setExpandedId(payload.task.id);
        setArtifactPath("");
      } else {
        setError(payload.error || `Analysis failed (${response.status}).`);
      }
    } catch {
      setError("Failed to reach the reverse-engineering service.");
    } finally {
      setBusy(false);
    }
  };

  const reanalyze = async (id: string) => {
    setBusy(true);
    setError("");
    try {
      const response = await controlFetch(`/api/reverse-engineering/${id}`, { method: "POST" });
      const payload = (await response.json()) as { ok?: boolean; task?: ReverseTask; error?: string };
      if (response.ok && payload.ok && payload.task) {
        setTasks((current) => current.map((task) => (task.id === id ? (payload.task as ReverseTask) : task)));
      } else {
        setError(payload.error || `Re-analysis failed (${response.status}).`);
      }
    } finally {
      setBusy(false);
    }
  };

  const compare = async (leftId: string, rightId: string) => {
    if (!rightId || comparing) return;
    setComparing(true);
    setError("");
    try {
      const response = await controlFetch("/api/reverse-engineering/compare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ leftId, rightId }),
      });
      const payload = (await response.json()) as { ok?: boolean; comparison?: ReverseComparison; error?: string };
      if (response.ok && payload.ok && payload.comparison) {
        setComparison(payload.comparison);
      } else {
        setError(payload.error || `Comparison failed (${response.status}).`);
      }
    } finally {
      setComparing(false);
    }
  };

  const remove = async (id: string) => {
    setBusy(true);
    try {
      const response = await controlFetch(`/api/reverse-engineering/${id}`, { method: "DELETE" });
      if (response.ok) setTasks((current) => current.filter((task) => task.id !== id));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.workbench}>
      <header className={styles.header}>
        <div>
          <h2>
            <Binary size={19} /> Reverse Lab
          </h2>
          <p className={styles.lede}>
            Evidence-led static triage of local artifacts — exact records, derived findings, and explicit
            residual unknowns. Deterministic, local-only, no uploads.
          </p>
        </div>
      </header>

      <section className={styles.analyzeRow}>
        <input
          className={styles.pathInput}
          value={artifactPath}
          onChange={(event) => setArtifactPath(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") void analyze();
          }}
          placeholder="C:\\path\\to\\binary.exe — absolute path of the artifact to triage"
          spellCheck={false}
          disabled={busy}
        />
        <button className={styles.analyzeButton} onClick={() => void analyze()} disabled={busy || !artifactPath.trim()}>
          {busy ? <Loader2 size={15} className={styles.spin} /> : <FileSearch size={15} />}
          {busy ? "Analyzing" : "Analyze"}
        </button>
      </section>
      {error && (
        <p className={styles.error}>
          <CircleAlert size={14} /> {error}
        </p>
      )}

      <section className={styles.history}>
        <h3>Analysis history {tasks.length > 0 && <span className={styles.count}>{tasks.length}</span>}</h3>
        {loaded && tasks.length === 0 && (
          <p className={styles.empty}>
            No artifacts analyzed yet. Point the workbench at any executable, package, archive, WASM module or
            script and it will classify the format, hash it, extract literals and surface findings.
          </p>
        )}
        <div className={styles.taskList}>
          {tasks.map((task) => (
            <article key={task.id} className={styles.taskCard}>
              <button
                className={styles.taskHead}
                onClick={() => {
                  setExpandedId(expandedId === task.id ? null : task.id);
                  setCompareTargetId("");
                  setComparison(null);
                }}
              >
                <span className={styles.format}>{task.formatLabel}</span>
                <span className={styles.fileName}>{task.fileName}</span>
                <span className={styles.meta}>
                  {formatBytes(task.sizeBytes)} · sha256 {task.sha256.slice(0, 12)}… · H={task.entropy}
                </span>
                {task.status === "partial" && <span className={`${styles.badge} ${styles.badgePartial}`}>partial</span>}
                {task.findings.some((finding) => finding.severity === "high") && (
                  <span className={`${styles.badge} ${styles.badgeHigh}`}>
                    <ShieldAlert size={12} /> high
                  </span>
                )}
              </button>
              {expandedId === task.id && (
                <div className={styles.detail}>
                  <p className={styles.summary}>{task.summary}</p>
                  <p className={styles.monoPath}>{task.path}</p>
                  <div className={styles.actions}>
                    <button onClick={() => void reanalyze(task.id)} disabled={busy}>
                      <RefreshCw size={13} /> Re-analyze
                    </button>
                    <button className={styles.danger} onClick={() => void remove(task.id)} disabled={busy}>
                      <Trash2 size={13} /> Delete
                    </button>
                  </div>
                  {tasks.length > 1 && (
                    <div className={styles.compareRow}>
                      <select
                        className={styles.compareSelect}
                        value={compareTargetId}
                        onChange={(event) => {
                          setCompareTargetId(event.target.value);
                          setComparison(null);
                        }}
                      >
                        <option value="">Compare with…</option>
                        {tasks
                          .filter((other) => other.id !== task.id)
                          .map((other) => (
                            <option key={other.id} value={other.id}>
                              {other.fileName} ({other.sha256.slice(0, 8)}…)
                            </option>
                          ))}
                      </select>
                      <button
                        onClick={() => void compare(task.id, compareTargetId)}
                        disabled={!compareTargetId || comparing}
                      >
                        {comparing ? <Loader2 size={13} className={styles.spin} /> : <GitCompare size={13} />}
                        Compare
                      </button>
                    </div>
                  )}
                  {comparison && (
                    <div className={styles.comparison}>
                      <p className={styles.comparisonSummary}>{comparison.summary}</p>
                      {(comparison.sections.added.length > 0 || comparison.sections.removed.length > 0) && (
                        <div className={styles.deltaGroup}>
                          <h5>Structure</h5>
                          {comparison.sections.added.map((item) => (
                            <p key={`a-${item}`} className={styles.deltaAdded}>+ {item}</p>
                          ))}
                          {comparison.sections.removed.map((item) => (
                            <p key={`r-${item}`} className={styles.deltaRemoved}>− {item}</p>
                          ))}
                        </div>
                      )}
                      {(comparison.endpoints.added.length > 0 || comparison.endpoints.removed.length > 0) && (
                        <div className={styles.deltaGroup}>
                          <h5>Endpoints</h5>
                          {comparison.endpoints.added.map((item) => (
                            <p key={`ea-${item}`} className={styles.deltaAdded}>+ {item}</p>
                          ))}
                          {comparison.endpoints.removed.map((item) => (
                            <p key={`er-${item}`} className={styles.deltaRemoved}>− {item}</p>
                          ))}
                        </div>
                      )}
                      {(comparison.findings.leftOnly.length > 0 || comparison.findings.rightOnly.length > 0) && (
                        <div className={styles.deltaGroup}>
                          <h5>Findings unique to one side</h5>
                          {comparison.findings.leftOnly.map((finding, index) => (
                            <p key={`lo-${index}`} className={styles.deltaRemoved}>left only · {finding.severity}: {finding.title}</p>
                          ))}
                          {comparison.findings.rightOnly.map((finding, index) => (
                            <p key={`ro-${index}`} className={styles.deltaAdded}>right only · {finding.severity}: {finding.title}</p>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  <TaskSection title="Evidence records" icon={<FileSearch size={13} />}>
                    {task.records.map((record, index) => (
                      <RecordView key={index} record={record} />
                    ))}
                    {task.records.length === 0 && <p className={styles.muted}>No records recorded.</p>}
                  </TaskSection>
                  <TaskSection title={`Findings (${task.findings.length})`} icon={<ShieldAlert size={13} />}>
                    {task.findings.map((finding) => (
                      <div key={finding.id} className={styles.finding}>
                        <span className={`${styles.badge} ${styles[`severity${finding.severity}`] ?? ""}`}>
                          {SEVERITY_LABELS[finding.severity] ?? finding.severity}
                        </span>
                        <div>
                          <strong>{finding.title}</strong>
                          <p>{finding.detail}</p>
                        </div>
                      </div>
                    ))}
                    {task.findings.length === 0 && <p className={styles.muted}>No findings.</p>}
                  </TaskSection>
                  <TaskSection title={`Residual unknowns (${task.unknowns.length})`} icon={<AlertTriangle size={13} />}>
                    {task.unknowns.map((unknown, index) => (
                      <div key={index} className={styles.unknown}>
                        <AlertTriangle size={12} />
                        <span>{unknown.question}</span>
                      </div>
                    ))}
                    {task.unknowns.length === 0 && <p className={styles.muted}>Nothing left unresolved.</p>}
                  </TaskSection>
                </div>
              )}
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}

function TaskSection({
  title,
  icon,
  children,
}: {
  title: string;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className={styles.section}>
      <h4>
        {icon} {title}
      </h4>
      {children}
    </section>
  );
}

function RecordView({ record }: { record: ReverseEvidenceRecord }) {
  return (
    <div className={styles.record}>
      <span className={styles.recordKind}>{record.kind}</span>
      <strong>{record.label}</strong>
      <code className={styles.recordDetail}>{JSON.stringify(record.detail)}</code>
    </div>
  );
}
