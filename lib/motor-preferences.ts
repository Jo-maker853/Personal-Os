/**
 * Motor preferences — how Jarvis's OWN mouse & keyboard behave on the real
 * device. Every real input path (click, scroll, type, drag, inter-action
 * pacing) reads these, so the agent moves the way the operator tuned it:
 * teleport-fast, glide-smooth, or human-like with a bezier hand and natural
 * typing rhythm.
 *
 * Shared by client (System Console deck) and server (system-bridge, motor
 * store). Pure module — no I/O, safe on both sides.
 */

export type MotorMotionProfile = "instant" | "smooth" | "human";

export const MOTOR_PROFILES: MotorMotionProfile[] = ["instant", "smooth", "human"];

export const MOTOR_PROFILE_LABELS: Record<MotorMotionProfile, string> = {
  instant: "Instant (teleport)",
  smooth: "Smooth glide",
  human: "Human hand",
};

export const MOTOR_PROFILE_DESCRIPTIONS: Record<MotorMotionProfile, string> = {
  instant: "Cursor jumps to the target in one step. Fastest, zero theatrics.",
  smooth: "Cursor glides along a straight eased path to the target.",
  human: "Cursor travels a curved bezier hand path with micro-jitter, like a person driving the mouse.",
};

export type MotorPreferences = {
  /** Cursor travel style for real mouse moves & clicks. */
  motionProfile: MotorMotionProfile;
  /** 1 (slow cinematic glide) – 10 (near instant). Affects path duration. */
  moveSpeed: number;
  /** Settle delay between arriving at a target and clicking, 0–500 ms. */
  preClickDelayMs: number;
  /** Gap between the two halves of a double click, 60–400 ms. */
  doubleClickGapMs: number;
  /** Default wheel notches per scroll command, 1–12. */
  scrollNotches: number;
  /** Emit notches one by one with micro-delays instead of one batch. */
  smoothScroll: boolean;
  /** Delay between notches when smooth scrolling, 5–120 ms. */
  scrollStepDelayMs: number;
  /** Effective typing speed for real keyboard input, 120–1400 WPM ceiling. */
  typingWpm: number;
  /** Type in small chunks with human-like irregular rhythm instead of one dump. */
  naturalTyping: boolean;
  /** Minimum gap between real input bursts (replaces the fixed 250 ms pace), 50–2000 ms. */
  paceGapMs: number;
  /** 1 (slow deliberate drag) – 10 (fast drag). */
  dragSpeed: number;
};

export const defaultMotorPreferences: MotorPreferences = {
  motionProfile: "human",
  moveSpeed: 6,
  preClickDelayMs: 90,
  doubleClickGapMs: 120,
  scrollNotches: 3,
  smoothScroll: true,
  scrollStepDelayMs: 24,
  typingWpm: 520,
  naturalTyping: true,
  paceGapMs: 250,
  dragSpeed: 6,
};

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === "number" ? Math.round(value) : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function pickBool(value: unknown, fallback: boolean): boolean {
  return value === undefined || value === null ? fallback : value === true;
}

function pickProfile(value: unknown): MotorMotionProfile {
  return MOTOR_PROFILES.includes(value as MotorMotionProfile) ? (value as MotorMotionProfile) : defaultMotorPreferences.motionProfile;
}

/** Coerce any untrusted payload (API body, stored JSON) into valid prefs. */
export function normalizeMotorPreferences(value: unknown): MotorPreferences {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ...defaultMotorPreferences };
  }
  const v = value as Partial<Record<keyof MotorPreferences, unknown>>;
  const d = defaultMotorPreferences;
  return {
    motionProfile: pickProfile(v.motionProfile),
    moveSpeed: clampInt(v.moveSpeed, 1, 10, d.moveSpeed),
    preClickDelayMs: clampInt(v.preClickDelayMs, 0, 500, d.preClickDelayMs),
    doubleClickGapMs: clampInt(v.doubleClickGapMs, 60, 400, d.doubleClickGapMs),
    scrollNotches: clampInt(v.scrollNotches, 1, 12, d.scrollNotches),
    smoothScroll: pickBool(v.smoothScroll, d.smoothScroll),
    scrollStepDelayMs: clampInt(v.scrollStepDelayMs, 5, 120, d.scrollStepDelayMs),
    typingWpm: clampInt(v.typingWpm, 120, 1400, d.typingWpm),
    naturalTyping: pickBool(v.naturalTyping, d.naturalTyping),
    paceGapMs: clampInt(v.paceGapMs, 50, 2000, d.paceGapMs),
    dragSpeed: clampInt(v.dragSpeed, 1, 10, d.dragSpeed),
  };
}

/** WPM → average milliseconds per keystroke (floored only to stay positive). */
export function msPerKeystroke(wpm: number): number {
  // ~5 keystrokes per word, 60_000 ms per minute.
  return Math.max(4, Math.round(60_000 / Math.max(1, wpm) / 5));
}
