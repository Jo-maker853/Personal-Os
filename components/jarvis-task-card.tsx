"use client";
import React, { useEffect, useRef, useState } from "react";
import { CheckCircle2, ChevronDown, ChevronUp, CircleAlert, Loader2, OctagonX, Radio } from "lucide-react";
import type { JarvisEvent } from "@/lib/jarvis-types";
import styles from "./jarvis-assistant.module.css";

export type JarvisTaskSummary = {
  id: string;
  title: string;
  mode: "chat" | "voice";
  source: "chat" | "api";
  status: "queued" | "running" | "completed" | "failed" | "cancelled";
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  stepCount: number;
  finalText?: string;
  error?: string;
};

type TaskEventEntry = {
  seq: number;
  at: number;
  event: JarvisEvent;
};

const STATUS_META: Record<JarvisTaskSummary["status"], { label: string; color: string }> = {
  queued: { label: "Queued", color: "#f59e0b" },
  running: { label: "Running", color: "#38bdf8" },
  completed: { label: "Completed", color: "#34d399" },
  failed: { label: "Failed", color: "#ef4444" },
  cancelled: { label: "Cancelled", color: "#94a3b8" },
};

/**
 * Live controller for one background Jarvis task. Subscribes to the task's
 * SSE stream the moment it mounts, replays buffered history, and offers
 * cancel + expandable activity feed. Used inline in the chat stream and in
 * the tasks drawer.
 */
export function JarvisTaskCard({
  taskId,
  initial,
  onCancel,
  defaultOpen = false,
}: {
  taskId: string;
  initial?: JarvisTaskSummary;
  onCancel?: (id: string) => void;
  defaultOpen?: boolean;
}) {
  const [task, setTask] = useState<JarvisTaskSummary | null>(initial || null);
  const [activity, setActivity] = useState<string[]>([]);
  const [expanded, setExpanded] = useState(defaultOpen);
  const [connected, setConnected] = useState(false);
  const eventSourceRef = useRef<EventSource | null>(null);

  useEffect(() => {
    if (!taskId) return;
    let cancelled = false;

    // Seed from the REST detail endpoint so a freshly spawned card renders
    // instantly even before the stream connects.
    fetch(`/api/jarvis/tasks/${taskId}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data?.task) setTask(data.task as JarvisTaskSummary);
      })
      .catch(() => {});

    const source = new EventSource(`/api/jarvis/tasks/${taskId}/stream?since=0`);
    eventSourceRef.current = source;
    source.onopen = () => setConnected(true);
    source.onerror = () => setConnected(false);
    source.onmessage = (message) => {
      try {
        const entry = JSON.parse(message.data) as TaskEventEntry;
        const event = entry.event;
        if (event.type === "task_status") {
          setTask((prev) =>
            prev
              ? { ...prev, status: event.status as JarvisTaskSummary["status"], stepCount: event.stepCount }
              : { id: taskId, title: taskId, mode: "chat", source: "api", createdAt: "", status: event.status as JarvisTaskSummary["status"], stepCount: event.stepCount },
          );
          if (["completed", "failed", "cancelled"].includes(event.status)) {
            source.close();
            setConnected(false);
          }
          return;
        }
        let line = "";
        if (event.type === "tool_start") line = event.label || event.tool;
        else if (event.type === "step") line = `Step ${event.index}: ${event.label}`;
        else if (event.type === "text_delta") return;
        else if (event.type === "tool_result") line = `${event.tool} → ${event.result?.ok ? "ok" : event.result?.error?.code || "failed"}`;
        else if (event.type === "error") line = `Error: ${event.message}`;
        if (line) setActivity((prev) => [...prev.slice(-40), line]);
      } catch {
        // Ignore malformed frames.
      }
    };

    return () => {
      cancelled = true;
      source.close();
      eventSourceRef.current = null;
    };
  }, [taskId]);

  const status = task?.status || "queued";
  const meta = STATUS_META[status];
  const finished = status === "completed" || status === "failed" || status === "cancelled";

  const cancel = async () => {
    try {
      await fetch(`/api/jarvis/tasks/${taskId}`, { method: "DELETE" });
      setTask((prev) => (prev ? { ...prev, status: "cancelled" } : prev));
      onCancel?.(taskId);
    } catch {
      // Leave the live stream to report the real terminal status.
    }
  };

  return (
    <div className={styles.taskCard} data-status={status}>
      <div className={styles.taskCardTop}>
        <span className={styles.taskCardStatusDot} style={{ background: meta.color, boxShadow: `0 0 8px ${meta.color}` }} />
        <div className={styles.taskCardTitle} title={task?.title}>
          {task?.title || "Background task"}
        </div>
        <span className={styles.taskCardStatus} style={{ color: meta.color }}>
          {status === "running" ? <Loader2 size={11} className={styles.spin} /> : null}
          {meta.label}
        </span>
      </div>
      <div className={styles.taskCardMeta}>
        <span>{task?.stepCount || 0} steps</span>
        <span className={styles.taskCardLive} data-on={connected && !finished}>
          <Radio size={10} /> {connected ? "live" : finished ? "ended" : "connecting…"}
        </span>
        <button type="button" className={styles.taskCardExpand} onClick={() => setExpanded((v) => !v)}>
          {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />} {expanded ? "Hide" : "Activity"}
        </button>
        {!finished && (
          <button type="button" className={styles.taskCardCancel} onClick={cancel} title="Cancel this task">
            <OctagonX size={12} /> Cancel
          </button>
        )}
      </div>
      {expanded && (
        <div className={styles.taskCardFeed}>
          {activity.length === 0 && !finished ? (
            <div className={styles.taskCardFeedEmpty}>Waiting for the agent to start…</div>
          ) : null}
          {finished && status === "failed" && task?.error ? (
            <div className={styles.taskCardFeedError}>
              <CircleAlert size={11} /> {task.error}
            </div>
          ) : null}
          {finished && status === "completed" && task?.finalText ? (
            <div className={styles.taskCardFeedResult}>
              <CheckCircle2 size={11} /> {task.finalText.slice(0, 400)}
            </div>
          ) : null}
          {activity.slice(-14).map((line, idx) => (
            <div key={idx} className={styles.taskCardFeedLine}>
              {line}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
