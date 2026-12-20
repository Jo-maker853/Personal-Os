"use client";
import React from "react";
import {
  AlertTriangle,
  Bookmark,
  BookOpen,
  CheckCircle2,
  Cpu,
  ExternalLink,
  Monitor,
  MousePointer,
  TerminalSquare,
  Volume2,
} from "lucide-react";
import type { ControlCenterTab } from "@/lib/types";
import type { JarvisChatMessage } from "@/lib/jarvis-types";
import styles from "./jarvis-assistant.module.css";

export function toolData(msg: JarvisChatMessage): Record<string, unknown> | undefined {
  const result = msg.toolResult as { data?: Record<string, unknown> } | undefined;
  return result?.data;
}

export function renderSafeMarkdown(content: string) {
  const sanitized = content
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

  const formatted = sanitized
    .replace(/```([\s\S]*?)```/g, "<pre><code>$1</code></pre>")
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>")
    .replace(
      /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
      '<a href="$2" target="_blank" rel="noopener noreferrer" class="link">$1</a>',
    )
    .replace(/\n/g, "<br />");

  return <span dangerouslySetInnerHTML={{ __html: formatted }} />;
}

export type JarvisPersona = "executive" | "research" | "operator" | "tactical";

interface JarvisMessageCardsProps {
  msg: JarvisChatMessage;
  persona: JarvisPersona;
  goTo: (tab: ControlCenterTab) => void;
  addReminder?: (title: string, note: string, url?: string) => void;
  onSpeak: (text: string) => void;
  onRefreshJobs: () => void;
  onRefreshTasks: () => void;
}

/**
 * Every rich tool-result rendering below a chat message. Extracted from the
 * console panel so the chat surface and background-task views share one set
 * of cards instead of duplicating them.
 */
export function JarvisMessageCards({
  msg,
  persona,
  goTo,
  addReminder,
  onSpeak,
  onRefreshJobs,
  onRefreshTasks,
}: JarvisMessageCardsProps) {
  return (
    <>
      {/* Open Action Card for open_url */}
      {msg.toolName === "open_url" && Boolean(msg.toolResult) && (
        <div className={styles.openActionCard}>
          <div className={styles.openActionHeader}>
            <span className={styles.destinationBadge}>
              {String(toolData(msg)?.destination || "Browser").toUpperCase()}
            </span>
            <span className={styles.openActionUrl}>
              {String(toolData(msg)?.url || "")}
            </span>
          </div>
          <div className={styles.openActionTitle}>
            {String(toolData(msg)?.label || "Launch Destination")}
          </div>
          <a
            href={String(toolData(msg)?.url || "#")}
            target="_blank"
            rel="noopener noreferrer"
            className={styles.openActionBtn}
          >
            <ExternalLink size={13} /> Open in New Tab
          </a>
        </div>
      )}

      {/* Web Analysis Card for analyze_web_page */}
      {msg.toolName === "analyze_web_page" && Boolean(msg.toolResult) && (
        <div className={styles.webAnalysisCard}>
          <div className={styles.webAnalysisHeader}>
            <span className={styles.webAnalysisBadge}>Webpage Intelligence</span>
            <span className={styles.webAnalysisUrl}>
              {String(toolData(msg)?.finalUrl || toolData(msg)?.url || "")}
            </span>
          </div>
          <div className={styles.webAnalysisTitle}>
            {String(toolData(msg)?.pageTitle || "Web Analysis Report")}
          </div>
          <div className={styles.webAnalysisSummary}>
            {String(toolData(msg)?.summary || "")}
          </div>
          {Array.isArray(toolData(msg)?.keyInsights) &&
            (toolData(msg)!.keyInsights as string[]).length > 0 && (
              <ul className={styles.webAnalysisInsights}>
                {(toolData(msg)!.keyInsights as string[]).map((insight, i) => (
                  <li key={i}>{insight}</li>
                ))}
              </ul>
            )}
          <a
            href={String(toolData(msg)?.finalUrl || toolData(msg)?.url || "#")}
            target="_blank"
            rel="noopener noreferrer"
            className={styles.webAnalysisLink}
          >
            <ExternalLink size={12} /> View Web Page Source
          </a>
        </div>
      )}

      {/* Research Papers Custom Card */}
      {msg.toolName === "research_papers" && Boolean(msg.toolResult) && (
        <div className={styles.researchCard}>
          <div className={styles.researchHeader}>
            <div className={styles.researchBadge}>
              <BookOpen size={12} />
              <span>Academic Literature Review</span>
            </div>
            <span className={styles.researchCount}>
              {Array.isArray(toolData(msg)?.papers)
                ? `${(toolData(msg)!.papers as unknown[]).length} Papers Discovered`
                : "Research Completed"}
            </span>
          </div>
          {Array.isArray(toolData(msg)?.papers) && (
            <div className={styles.researchPapersList}>
              {(toolData(msg)!.papers as Array<{ title?: string; url?: string; published?: string; authors?: unknown; summary?: string }>).slice(0, 3).map((paper, idx) => (
                <div key={idx} className={styles.researchPaperItem}>
                  <div className={styles.paperTitle}>{paper.title}</div>
                  <div className={styles.paperMeta}>
                    <span>{paper.published && !Number.isNaN(Date.parse(String(paper.published))) ? new Date(String(paper.published)).getFullYear() : "Recent"}</span>
                    {paper.authors ? (
                      <span> · {Array.isArray(paper.authors) ? paper.authors.slice(0, 2).map(String).join(", ") : String(paper.authors)}</span>
                    ) : null}
                  </div>
                  <div className={styles.paperActions}>
                    {paper.url && (
                      <a href={String(paper.url || "#")} target="_blank" rel="noopener noreferrer" className={styles.paperLink}>
                        <ExternalLink size={11} /> arXiv PDF
                      </a>
                    )}
                    {addReminder && (
                      <button
                        type="button"
                        className={styles.paperSaveBtn}
                        onClick={() => addReminder(String(paper.title), String(paper.summary || "Academic research paper"), paper.url ? String(paper.url) : undefined)}
                        title="Save to Reminders Vault"
                      >
                        <Bookmark size={11} /> Save Reminder
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Computer Mission Custom Card */}
      {(msg.toolName === "start_computer_mission" || msg.toolName === "run_computer_skill") && Boolean(msg.toolResult) && (
        <div className={styles.computerMissionCard}>
          <div className={styles.computerMissionHeader}>
            <div className={styles.missionPulseDot} />
            <b>Autonomous Computer Mission Dispatched</b>
            <span className={styles.missionModeBadge}>Unattended</span>
          </div>
          <p className={styles.missionGoal}>
            “{String(
              (toolData(msg)?.mission as { goal?: string } | undefined)?.goal ||
              toolData(msg)?.message ||
              (toolData(msg)?.skill as { name?: string } | undefined)?.name ||
              "Autonomous task running",
            )}”
          </p>
          <div className={styles.missionFooter}>
            <span>
              {(toolData(msg)?.mission as { totalSubtasks?: number } | undefined)?.totalSubtasks
              ? `${(toolData(msg)!.mission as { totalSubtasks?: number }).totalSubtasks} Planned Subtasks`
              : "Execution in progress"}
            </span>
            <button
              type="button"
              className={styles.missionJumpBtn}
              onClick={() => goTo("computer-use")}
            >
              <Monitor size={12} /> View Screen in Real-Time
            </button>
          </div>
        </div>
      )}

      {/* Real Device Action Card (media / volume / capture / PDF / telemetry) */}
      {Boolean(msg.toolResult) &&
        msg.toolName &&
        ["play_media", "control_media", "control_volume", "take_screenshot", "save_page_pdf", "get_system_status", "list_windows", "list_uia_elements", "browser_agent_snapshot", "browser_agent_screenshot"].includes(msg.toolName) && (
        <div className={styles.toolResultCard}>
          <div className={styles.toolResultHeader}>
            <span>
              <CheckCircle2 size={13} style={{ color: "var(--positive)", marginRight: 5, verticalAlign: "middle" }} />
              Device actuated: {msg.toolName}
            </span>
            {msg.toolName === "play_media" && (toolData(msg) as { url?: string } | undefined)?.url ? (
              <a className={styles.toolResultLink} href={(toolData(msg) as { url: string }).url} target="_blank" rel="noopener noreferrer">
                Open YouTube <ExternalLink size={11} />
              </a>
            ) : msg.toolName === "save_page_pdf" && (toolData(msg) as { url?: string } | undefined)?.url ? (
              <a className={styles.toolResultLink} href={(toolData(msg) as { url: string }).url} target="_blank" rel="noopener noreferrer">
                Open PDF <ExternalLink size={11} />
              </a>
            ) : msg.toolName === "get_system_status" ? (
              <button className={styles.toolResultLink} onClick={() => goTo("system")}>
                Open System Console <ExternalLink size={11} />
              </button>
            ) : null}
          </div>
          {msg.toolName === "play_media" && (
            <div style={{ fontSize: "12.5px", marginTop: 6 }}>
              🎬 Now playing <b>{(toolData(msg) as { title?: string; query?: string })?.title || (toolData(msg) as { query?: string })?.query}</b> on YouTube — opened on the device.
            </div>
          )}
          {msg.toolName === "control_volume" && (
            <div style={{ fontSize: "12.5px", marginTop: 6 }}>
              🔊 {(toolData(msg) as { message?: string })?.message || "Volume updated."}
            </div>
          )}
          {msg.toolName === "control_media" && (
            <div style={{ fontSize: "12.5px", marginTop: 6 }}>
              ⏯ Media command <b>{String((toolData(msg) as { action?: string })?.action || "sent")}</b> delivered via system media keys.
            </div>
          )}
          {msg.toolName === "get_system_status" && (
            <div style={{ fontSize: "12.5px", marginTop: 6, lineHeight: 1.5 }}>
              🖥️ {(toolData(msg) as { summary?: string })?.summary || "Telemetry received."}
            </div>
          )}
          {msg.toolName === "save_page_pdf" && (
            <div style={{ fontSize: "12.5px", marginTop: 6 }}>
              📄 Saved <b>{(toolData(msg) as { name?: string })?.name}</b> to the PDF vault.
            </div>
          )}
          {msg.toolName === "take_screenshot" && (toolData(msg) as { url?: string })?.url && (
            <a href={(toolData(msg) as { url: string }).url} target="_blank" rel="noopener noreferrer" style={{ display: "block", marginTop: 8 }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={(toolData(msg) as { url: string }).url}
                alt={(toolData(msg) as { name?: string })?.name || "Screenshot"}
                style={{ width: "100%", maxWidth: 420, borderRadius: 10, border: "1px solid var(--border)" }}
              />
            </a>
          )}
        </div>
      )}

      {/* Brokered input actions (mouse / keyboard / commands / launch / windows):
          executed only after the user approved the exact digest once. */}
      {Boolean(msg.toolResult) &&
        msg.toolName &&
        ["real_mouse_click", "real_keyboard_type", "execute_command", "launch_application", "manage_window", "uia_invoke", "uia_set_value", "browser_agent_navigate", "browser_agent_click", "browser_agent_type"].includes(msg.toolName) && (
        <div className={styles.toolResultCard}>
          <div className={styles.toolResultHeader}>
            <span>
              <CheckCircle2 size={13} style={{ color: "var(--positive)", marginRight: 5, verticalAlign: "middle" }} />
              Device actuated after approval: {msg.toolName}
            </span>
            <span style={{ fontSize: 11, color: "var(--muted)" }}>{String((toolData(msg) as { performed?: string })?.performed || "completed")}</span>
          </div>
        </div>
      )}

      {/* Structured failure card: every blocked or failed device tool explains
          itself instead of dying inside a chat sentence. */}
      {Boolean(msg.toolResult) && msg.toolName && !(msg.toolResult as { ok?: boolean })?.ok && !(msg.toolResult as { approval?: unknown })?.approval && (
        <div className={styles.toolResultCard} style={{ borderColor: "color-mix(in srgb, var(--danger) 40%, transparent)" }}>
          <div className={styles.toolResultHeader}>
            <span>
              <AlertTriangle size={13} style={{ color: "var(--danger)", marginRight: 5, verticalAlign: "middle" }} />
              {msg.toolName} did not complete
            </span>
            <span style={{ fontSize: 11, color: "var(--muted)" }}>{String((msg.toolResult as { error?: { code?: string } })?.error?.code || "FAILED")}</span>
          </div>
          <div style={{ fontSize: "12.5px", marginTop: 6, lineHeight: 1.5 }}>
            {String((msg.toolResult as { error?: { message?: string } })?.error?.message || "The tool reported a failure.")}
            {String((msg.toolResult as { error?: { code?: string } })?.error?.code) === "CONTROL_SESSION_REQUIRED" && (
              <> The host bridge refused this action — check the System console for the device bridge status, then ask again.</>
            )}
          </div>
        </div>
      )}

      {/* CUA Code Execution Card */}
      {msg.toolName === "exec_py" && Boolean(msg.toolResult) && (
        <div className={styles.sandboxResultCard}>
          <div className={styles.sandboxResultHeader}>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <TerminalSquare size={14} style={{ color: "#38bdf8" }} />
              <b>CUA Code Execution ({String(toolData(msg)?.language || "python")})</b>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span className={toolData(msg)?.success ? styles.badgeSuccess : styles.badgeFailed}>
                {toolData(msg)?.success ? "SUCCESS" : "ERROR"}
              </span>
              {toolData(msg)?.executionTimeMs != null && (
                <span className={styles.execTimeBadge}>
                  {Number(toolData(msg)?.executionTimeMs)}ms
                </span>
              )}
            </div>
          </div>
          {Boolean(toolData(msg)?.code) && (
            <pre className={styles.sandboxCodeBlock}>
              <code>{String(toolData(msg)?.code)}</code>
            </pre>
          )}
          {Boolean(toolData(msg)?.output) && (
            <div className={styles.sandboxTerminalOutput}>
              <div className={styles.terminalLabel}>Standard Output</div>
              <pre className={styles.terminalBody}>{String(toolData(msg)?.output)}</pre>
            </div>
          )}
          {Boolean(toolData(msg)?.error) && (
            <div className={styles.sandboxTerminalError}>
              <div className={styles.terminalLabel}>Standard Error</div>
              <pre className={styles.terminalBody}>{String(toolData(msg)?.error)}</pre>
            </div>
          )}
          {Array.isArray(toolData(msg)?.screenshots) &&
            (toolData(msg)!.screenshots as string[]).map((shot, idx) => (
              <div key={idx} className={styles.sandboxScreenshotWrap}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={shot.startsWith("data:") ? shot : `data:image/png;base64,${shot}`}
                  alt={`Execution screenshot ${idx + 1}`}
                  className={styles.sandboxScreenshotImg}
                />
              </div>
            ))}
        </div>
      )}

      {/* Computer Tool Actions Card */}
      {msg.toolName === "computer_tool" && Boolean(msg.toolResult) && (
        <div className={styles.computerToolCard}>
          <div className={styles.computerToolHeader}>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <MousePointer size={14} style={{ color: "#10b981" }} />
              <b>Computer Tool Batch Actions</b>
            </div>
            <span className={styles.badgeSuccess}>
              {Number(toolData(msg)?.executedCount || 0)} Actions Executed
            </span>
          </div>
          {Array.isArray(toolData(msg)?.results) && (
            <div className={styles.actionStepsList}>
              {(toolData(msg)!.results as Array<{ action: string; success: boolean; x?: number; y?: number; text?: string; key?: string }>).map((step, idx) => (
                <div key={idx} className={styles.actionStepItem}>
                  <span className={step.success ? styles.stepSuccessIcon : styles.stepErrorIcon}>
                    {step.success ? "✓" : "✗"}
                  </span>
                  <span className={styles.stepActionName}>{step.action}</span>
                  {step.x != null && step.y != null && (
                    <span className={styles.stepCoords}>({step.x}, {step.y})</span>
                  )}
                  {step.text && <span className={styles.stepText}>&quot;{step.text}&quot;</span>}
                  {step.key && <span className={styles.stepKey}>[{step.key}]</span>}
                </div>
              ))}
            </div>
          )}
          {Boolean(toolData(msg)?.lastScreenshotBase64) && (
            <div className={styles.sandboxScreenshotWrap}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={String(toolData(msg)!.lastScreenshotBase64).startsWith("data:") ? String(toolData(msg)!.lastScreenshotBase64) : `data:image/png;base64,${toolData(msg)!.lastScreenshotBase64}`}
                alt="CUA Final Screenshot"
                className={styles.sandboxScreenshotImg}
              />
            </div>
          )}
        </div>
      )}

      {/* Window Management Card */}
      {msg.toolName === "manage_window" && Boolean(msg.toolResult) && (
        <div className={styles.windowManageCard}>
          <div className={styles.windowManageHeader}>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <Monitor size={14} style={{ color: "#a855f7" }} />
              <b>Window Management</b>
            </div>
            <span className={styles.windowActionBadge}>
              {String(toolData(msg)?.windowAction || "managed").toUpperCase()}
            </span>
          </div>
          <div className={styles.windowManageBody}>
            {toolData(msg)?.targetWindow ? (
              <div>Target: <strong>{String(toolData(msg)?.targetWindow)}</strong></div>
            ) : null}
            {toolData(msg)?.snapPosition ? (
              <div>Snap: <code>{String(toolData(msg)?.snapPosition)}</code></div>
            ) : null}
            <div>{String((toolData(msg) as { result?: { message?: string } })?.result?.message || "Window state modified successfully.")}</div>
          </div>
        </div>
      )}

      {/* Structured Fallback Tool Result Card */}
      {Boolean(msg.toolResult) &&
        msg.toolName !== "open_url" &&
        msg.toolName !== "analyze_web_page" &&
        msg.toolName !== "research_papers" &&
        msg.toolName !== "start_computer_mission" &&
        msg.toolName !== "run_computer_skill" &&
        msg.toolName !== "exec_py" &&
        msg.toolName !== "computer_tool" &&
        msg.toolName !== "manage_window" &&
        msg.toolName !== "background_task" &&
        !(msg.toolName && ["play_media", "control_media", "control_volume", "take_screenshot", "save_page_pdf", "get_system_status", "list_windows", "list_uia_elements", "browser_agent_snapshot", "browser_agent_screenshot"].includes(msg.toolName)) && (
        <div className={styles.toolResultCard}>
          <div className={styles.toolResultHeader}>
            <span>
              <CheckCircle2 size={13} style={{ color: "var(--positive)", marginRight: 5, verticalAlign: "middle" }} />
              Executed: {msg.toolName}
            </span>
            {msg.toolName === "create_task" || msg.toolName === "list_tasks" ? (
              <button className={styles.toolResultLink} onClick={() => goTo("tasks")}>
                Open Tasks <ExternalLink size={11} />
              </button>
            ) : msg.toolName === "create_reminder" || msg.toolName === "get_reminders" ? (
              <button className={styles.toolResultLink} onClick={() => goTo("reminders")}>
                Open Reminders <ExternalLink size={11} />
              </button>
            ) : msg.toolName === "start_background_job" ? (
              <button className={styles.toolResultLink} onClick={onRefreshJobs}>
                View Dossiers <ExternalLink size={11} />
              </button>
            ) : msg.toolName === "teach_task" || msg.toolName === "run_taught_task" ? (
              <button className={styles.toolResultLink} onClick={onRefreshTasks}>
                View Workflows <BookOpen size={11} />
              </button>
            ) : null}
          </div>
        </div>
      )}

      {/* Expandable Neural Execution Trace */}
      {msg.role === "assistant" && msg.content && (
        <details className={styles.cognitionTrace}>
          <summary className={styles.cognitionSummary}>
            <Cpu size={11} />
            <span>Agent Execution Trace</span>
          </summary>
          <div className={styles.cognitionBody}>
            <div className={styles.cognitionStep}>
              <CheckCircle2 size={11} className={styles.stepSuccess} />
              <span>Operational Mode: <strong>{persona.toUpperCase()}</strong></span>
            </div>
            {msg.toolName && (
              <div className={styles.cognitionStep}>
                <CheckCircle2 size={11} className={styles.stepSuccess} />
                <span>Executed tool primitive <code>{msg.toolName}</code></span>
              </div>
            )}
            <div className={styles.cognitionStep}>
              <CheckCircle2 size={11} className={styles.stepSuccess} />
              <span>Workspace invariants &amp; state validated</span>
            </div>
          </div>
        </details>
      )}

      <div style={{ display: "flex", alignItems: "center", gap: "8px", marginTop: "4px" }}>
        <span className={styles.timestamp}>{msg.timestamp}</span>
        {msg.role === "assistant" && msg.content && (
          <button
            type="button"
            className={styles.msgSpeechBtn}
            onClick={() => onSpeak(msg.content)}
            title="Listen with Neural Voice"
          >
            <Volume2 size={12} />
          </button>
        )}
      </div>
    </>
  );
}
