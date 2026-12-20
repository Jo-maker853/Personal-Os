import type { LiveStory, ReminderItem, TaskItem } from "./types";

export type JarvisMessageRole = "user" | "assistant" | "tool";

export type JarvisChatMessage = {
  id: string;
  role: JarvisMessageRole;
  content: string;
  toolCallId?: string;
  toolName?: string;
  toolResult?: unknown;
  timestamp: string;
};

export type JarvisActionConfirmation = {
  actionId: string;
  confirmed: boolean;
};

export type JarvisChatRequest = {
  conversationId?: string;
  /** Active Crew agent — routes the turn through a user-created specialist persona. */
  agentId?: string;
  messages: Array<{
    role: JarvisMessageRole;
    content: string;
    toolCallId?: string;
  }>;
  mode: "chat" | "voice";
  /** Voice Stage capability mode — tunes the brain's persona and step budget. */
  voiceMode?: "general" | "deep_work" | "creative" | "system_control" | "learning" | "quick_actions";
  /** Set by the Deep Work engine on its own stage turns so long-haul escalation never recurses. */
  deepWorkInternal?: string;
  confirmation?: JarvisActionConfirmation;
  clientTimeZone?: string;
};

export type ToolResult<T = unknown> = {
  ok: boolean;
  data?: T;
  error?: {
    code: string;
    message: string;
    retryable: boolean;
  };
  /** Present when a blocked sensitive device action is awaiting one-time user approval. */
  approval?: DeviceApprovalProposal;
  meta?: {
    source?: string;
    timestamp: string;
    truncated?: boolean;
  };
};

/**
 * A sensitive device action proposed inside a chat/voice stream. Confirming it
 * approves `digest` once, then the UI replays {tool, args} to the non-streaming
 * broker at /api/control/execute, which consumes the receipt and actuates.
 */
export type DeviceApprovalProposal = {
  digest: string;
  endpoint: string;
  tool: string;
  args: Record<string, unknown>;
  title: string;
  detail: string;
};

export type ProposedAction = {
  actionId: string;
  type: string;
  summary: string;
  details: Record<string, unknown>;
  recordIds?: Array<string | number>;
  expiresAt: number;
};

export type JarvisEvent =
  | { type: "text_delta"; text: string }
  | { type: "tool_start"; tool: string; label: string }
  | { type: "tool_result"; tool: string; result: ToolResult }
  | { type: "step"; index: number; label: string }
  | { type: "task_status"; taskId: string; status: string; stepCount: number }
  | { type: "confirmation_required"; actionId: string; action: ProposedAction }
  | { type: "device_approval_required"; tool: string; label: string; approval: DeviceApprovalProposal }
  /** Emitted once per objective: the deterministic analyze → plan result. */
  | { type: "analysis"; domain: string; intent: string; plan: string[] }
  | { type: "error"; code: string; message: string; retryable: boolean }
  | { type: "done"; conversationId: string };

// Tool Argument Types
export type CreateTaskArgs = {
  title: string;
  due?: string;
  priority?: "low" | "medium" | "high" | "urgent" | string;
  notes?: string;
  recurrence?: "One-time" | "Daily" | "Weekly" | "Monthly" | string;
};

export type ListTasksArgs = {
  status?: "active" | "completed" | "all";
  search?: string;
  limit?: number;
  dateRange?: "today" | "upcoming" | "overdue" | "all";
};

export type CompleteTaskArgs = {
  taskId?: string | number;
  taskQuery?: string;
  confirmed?: boolean;
};

export type CreateReminderArgs = {
  url?: string;
  note: string;
  title?: string;
  accent?: string;
};

export type GetRemindersArgs = {
  search?: string;
  limit?: number;
};

export type GetIndustryNewsArgs = {
  topic?: string;
  limit?: number;
};

export type GetDailyBriefArgs = {
  lookbackDays?: number;
};

export type GetMentionsArgs = {
  sentiment?: string;
  search?: string;
  limit?: number;
};

export type GetAudienceStatsArgs = {
  platform?: string;
  timeRange?: string;
};

export type OpenUrlArgs = {
  url?: string;
  destination?: string;
  searchQuery?: string;
  label?: string;
  openOnDevice?: boolean;
};

export type TeachTaskArgs = {
  name: string;
  triggerPhrase: string;
  description?: string;
  steps: Array<{
    id?: string;
    instruction: string;
    tool?: string;
    args?: Record<string, unknown>;
  }>;
};

export type RunTaughtTaskArgs = {
  taskId?: string;
  taskName?: string;
  triggerPhrase?: string;
};

/** save_document — persists a long-form artifact (essay, report, story) to the
 *  user's Documents/Jarvis folder. The destination folder is fixed server-side;
 *  only the title influences the generated file name. */
export type SaveDocumentArgs = {
  title?: string;
  content?: string;
  kind?: string;
};

export type ListTaughtTasksArgs = {
  limit?: number;
};

export type AnalyzeWebPageArgs = {
  url: string;
  instruction?: string;
  extractQuestions?: string[];
};

export type TaughtTaskSchedule = {
  type: "manual" | "one_time" | "recurring";
  scheduledTime?: string;
  inMinutes?: number;
  intervalMinutes?: number;
};

export type ScheduleTaughtTaskArgs = {
  taskId?: string;
  taskName?: string;
  triggerPhrase?: string;
  schedule: TaughtTaskSchedule;
};

export type StartComputerMissionArgs = {
  goal: string;
  expectedOutcome?: string;
  mode?: "away" | "interactive";
  userAway?: boolean;
};

export type RunComputerSkillArgs = {
  skillName?: string;
  skillId?: string;
  triggerPhrase?: string;
  parameters?: Record<string, string | number | boolean>;
};

export type TeachComputerSkillArgs = {
  name: string;
  triggerPhrase: string;
  description?: string;
  steps: Array<{
    id?: string;
    action: string;
    description: string;
    value?: string;
    target?: Record<string, unknown>;
  }>;
};

export type GetComputerStatusArgs = {
  limit?: number;
};

export type TriageArtifactArgs = {
  path: string;
};

export type CompareArtifactsArgs = {
  leftId?: string;
  rightId?: string;
  leftPath?: string;
  rightPath?: string;
};

// --- Device bridge tools (real system actuation) ---

export type PlayMediaArgs = {
  query: string;
  kind?: "song" | "video" | "playlist" | string;
};

export type ControlMediaArgs = {
  action: "play" | "pause" | "toggle" | "next" | "previous" | "stop" | string;
};

export type ControlVolumeArgs = {
  action: "get" | "set" | "increase" | "decrease" | "mute" | "unmute" | string;
  level?: number;
  step?: number;
};

export type TakeScreenshotArgs = {
  label?: string;
};

export type SavePagePdfArgs = {
  url: string;
  name?: string;
};

export type GetSystemStatusArgs = {
  detail?: "full" | "compact";
};

export type ListWindowsArgs = {
  limit?: number;
};

export type ResearchPapersArgs = {
  query: string;
  limit?: number;
};

export type StartBackgroundJobArgs = {
  query: string;
  type?: "paper_research" | "web_deep_dive";
};

export type GetBackgroundJobsArgs = {
  limit?: number;
};

export type TaughtTaskRun = {
  id: string;
  taskId: string;
  taskName: string;
  triggeredBy: "user" | "scheduler" | "voice";
  status: "completed" | "failed";
  stepResults: Array<{ stepIndex: number; instruction: string; result: unknown; success: boolean }>;
  summary?: string;
  executedAt: string;
  durationMs?: number;
};

export type JarvisUiState =
  | "idle"
  | "sending"
  | "streaming"
  | "awaiting_confirmation"
  | "listening"
  | "transcribing"
  | "speaking"
  | "error";

export type ExecPyArgs = {
  code: string;
  sessionId?: string;
  language?: "python" | "powershell";
};

export type ComputerToolArgs = {
  actions: Array<{
    type: "click" | "double_click" | "triple_click" | "middle_click" | "right_click" | "mouse_down" | "mouse_up" | "drag" | "move" | "scroll" | "keypress" | "type" | "wait" | "screenshot";
    button?: "left" | "right" | "middle";
    x?: number;
    y?: number;
    startX?: number;
    startY?: number;
    endX?: number;
    endY?: number;
    text?: string;
    keys?: string;
    combo?: string;
    dx?: number;
    dy?: number;
    delayMs?: number;
  }>;
  sessionId?: string;
};

export type ManageWindowArgs = {
  action: "focus" | "minimize" | "maximize" | "restore" | "close" | "snap" | "list";
  title?: string;
  side?: "left" | "right" | "top" | "bottom";
};

export type FindAndOpenFileArgs = {
  query: string;
  reveal?: boolean;
};

export type OpenFolderArgs = {
  folder: string;
};

export type ManageProcessesArgs = {
  action?: "list" | "kill";
  target?: string;
  limit?: number;
};

export type VoiceSynthesisRequest = {
  text: string;
  voice?: string;
  rate?: string;
  pitch?: string;
};

// --- Android (paired phone) bridge tool arguments ---

export type AndroidStatusArgs = Record<string, never>;
export type AndroidHomeArgs = Record<string, never>;
export type AndroidBackArgs = Record<string, never>;
export type AndroidScreenshotArgs = Record<string, never>;
export type AndroidOpenAppArgs = { app: string };
export type AndroidOpenUrlArgs = { url: string };
export type AndroidTapArgs = { x: number; y: number };
export type AndroidSwipeArgs = { x1: number; y1: number; x2: number; y2: number; durationMs?: number };
export type AndroidTypeArgs = { text: string };
