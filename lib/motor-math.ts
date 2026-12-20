/**
 * Pure motor math for Jarvis's real mouse & keyboard. Turns motor preferences
 * into concrete motion plans: cursor paths (instant / eased / human bezier),
 * wheel-notch schedules, and typing chunk rhythms. No I/O — fully unit-testable.
 */
import type { MotorMotionProfile, MotorPreferences } from "./motor-preferences";
import { msPerKeystroke } from "./motor-preferences";

export type PathWaypoint = {
  x: number; // normalized 0–1000
  y: number; // normalized 0–1000
  delayMs: number; // wait AFTER arriving at this waypoint
};

type Screen = { width: number; height: number };

function clampNorm(value: number): number {
  return Math.max(0, Math.min(1000, Math.round(value)));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Ease-in-out quadratic — gentle start and arrival, brisk middle. */
function easeInOutQuad(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

/** px/ms cursor speed from the 1–10 preference. Speed 6 ≈ a working hand. */
export function cursorPxPerMs(moveSpeed: number): number {
  return 0.6 + Math.max(1, Math.min(10, moveSpeed)) * 0.45;
}

export type CursorPlanOptions = {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  profile: MotorMotionProfile;
  moveSpeed: number;
  screen: Screen;
  /** Injectable RNG for deterministic tests; defaults to Math.random. */
  rand?: () => number;
};

/**
 * Plan cursor travel between two normalized points.
 * - instant: one waypoint, zero delay (previous behavior).
 * - smooth: eased straight glide.
 * - human: quadratic bezier with a perpendicular bow plus micro-jitter, and
 *   irregular per-step delays — a hand on a mouse, not a plotter.
 */
export function planCursorPath(opts: CursorPlanOptions): PathWaypoint[] {
  const { profile, screen, rand = Math.random } = opts;
  const to: PathWaypoint = { x: clampNorm(opts.toX), y: clampNorm(opts.toY), delayMs: 0 };
  if (profile === "instant") return [to];

  const fromX = clampNorm(opts.fromX);
  const fromY = clampNorm(opts.fromY);
  const dxNorm = to.x - fromX;
  const dyNorm = to.y - fromY;
  const distancePx = Math.hypot((dxNorm / 1000) * (screen.width - 1), (dyNorm / 1000) * (screen.height - 1));
  if (distancePx < 3) return [to];

  const totalMs = Math.max(40, Math.min(2200, Math.round(distancePx / cursorPxPerMs(opts.moveSpeed))));
  const stepPx = profile === "human" ? 22 : 55;
  const stepCount = Math.max(2, Math.min(48, Math.round(distancePx / stepPx)));

  // Perpendicular bow for the human hand; smoothed profile stays straight.
  let ctrlX = lerp(fromX, to.x, 0.5);
  let ctrlY = lerp(fromY, to.y, 0.5);
  if (profile === "human" && distancePx > 24) {
    const bow = (0.08 + rand() * 0.1) * (rand() < 0.5 ? -1 : 1);
    ctrlX += -dyNorm * bow;
    ctrlY += dxNorm * bow;
  }

  const waypoints: PathWaypoint[] = [];
  let previousT = 0;
  for (let i = 1; i <= stepCount; i++) {
    const linear = i / stepCount;
    const t = profile === "human" ? easeInOutQuad(linear) : linear;
    let x: number;
    let y: number;
    if (profile === "human") {
      const mt = 1 - t;
      x = mt * mt * fromX + 2 * mt * t * ctrlX + t * t * to.x;
      y = mt * mt * fromY + 2 * mt * t * ctrlY + t * t * to.y;
      // Micro-jitter that fades near both ends so arrival is precise.
      const fade = Math.sin(Math.PI * linear);
      x += (rand() - 0.5) * 4.5 * fade;
      y += (rand() - 0.5) * 4.5 * fade;
    } else {
      x = lerp(fromX, to.x, t);
      y = lerp(fromY, to.y, t);
    }
    const delayMs = Math.max(0, Math.round(totalMs * (t - previousT)));
    previousT = t;
    waypoints.push({ x: clampNorm(x), y: clampNorm(y), delayMs });
  }
  // Guarantee the exact target as the final arrival point.
  waypoints.push(to);
  return waypoints;
}

export type NotchStep = { notches: number; delayMs: number };

export type ScrollPlanOptions = {
  dyNorm: number;
  prefs: Pick<MotorPreferences, "smoothScroll" | "scrollStepDelayMs">;
  /** Fallback magnitude when the caller supplies no explicit delta. */
  defaultNotches?: number;
  maxNotches?: number;
};

/**
 * Wheel plan. dyNorm maps to notches at 120 units/notch (legacy mapping),
 * hard-capped at ±maxNotches (12) like the legacy path. smoothScroll explodes
 * the batch into single-notch ticks separated by scrollStepDelayMs.
 */
export function planScrollNotches(opts: ScrollPlanOptions): NotchStep[] {
  const max = Math.max(1, Math.min(12, opts.maxNotches ?? 12));
  let total = Math.round(opts.dyNorm / 120);
  if (opts.dyNorm === 0 && opts.defaultNotches) total = Math.max(-max, Math.min(max, Math.round(opts.defaultNotches)));
  total = Math.max(-max, Math.min(max, total));
  if (total === 0) return [];
  if (!opts.prefs.smoothScroll || Math.abs(total) === 1) return [{ notches: total, delayMs: 0 }];
  const step = total > 0 ? 1 : -1;
  return Array.from({ length: Math.abs(total) }, () => ({ notches: step, delayMs: opts.prefs.scrollStepDelayMs }));
}

export type TypingChunk = { chunk: string; delayMs: number };

export type TypingPlanOptions = {
  text: string;
  wpm: number;
  natural: boolean;
  rand?: () => number;
};

/**
 * Keyboard plan. natural=false keeps the legacy single SendKeys dump.
 * natural=true emits 2–6 character chunks at WPM-derived cadence with
 * ±35% human jitter between chunks. Total characters are preserved exactly.
 */
export function planTypingChunks(opts: TypingPlanOptions): TypingChunk[] {
  const text = opts.text || "";
  if (!text) return [];
  if (!opts.natural) return [{ chunk: text, delayMs: 0 }];
  const rand = opts.rand ?? Math.random;
  const perKey = msPerKeystroke(opts.wpm);
  const chunks: TypingChunk[] = [];
  let index = 0;
  while (index < text.length) {
    const size = 2 + Math.floor(rand() * 5); // 2–6 chars
    const chunk = text.slice(index, index + size);
    index += chunk.length;
    const jitter = 0.65 + rand() * 0.7; // ±35%
    chunks.push({ chunk, delayMs: index < text.length ? Math.max(8, Math.round(perKey * chunk.length * jitter)) : 0 });
  }
  return chunks;
}

/** Total scripted wait across any plan with delayMs fields — used to scale the PowerShell timeout. */
export function totalDelayMs(steps: Array<{ delayMs: number }>): number {
  return steps.reduce((sum, s) => sum + Math.max(0, s.delayMs), 0);
}
