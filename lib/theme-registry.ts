/**
 * Theme registry for the Agentic OS shell.
 *
 * Pure data + validation helpers only: no DOM, no window, no React. The ids
 * here are the exact `data-theme` values the token overrides in
 * app/globals.css respond to, so they must stay stable kebab-case.
 */

export type ThemeId =
  | "obsidian"
  | "aurora"
  | "nebula"
  | "cyber"
  | "nord"
  | "paper";

export type ThemeMode = "dark" | "light";

export interface ThemeDefinition {
  readonly id: ThemeId;
  readonly name: string;
  readonly description: string;
  /** CSS background value used for the swatch chip in the picker UI. */
  readonly swatch: string;
  readonly mode: ThemeMode;
}

export const DEFAULT_THEME_ID: ThemeId = "obsidian";

export const THEME_STORAGE_KEY = "agentic-theme";

export const THEMES: readonly ThemeDefinition[] = [
  {
    id: "obsidian",
    name: "Obsidian",
    description: "Deep-space navy with electric cyan — the signature look",
    swatch: "linear-gradient(135deg, #02070B 0%, #0D1D2B 55%, #1BC5EA 100%)",
    mode: "dark",
  },
  {
    id: "aurora",
    name: "Aurora",
    description: "Cool teal and mint drifting over deep blue-black ice",
    swatch: "linear-gradient(135deg, #041016 0%, #0A2831 55%, #34E1B5 100%)",
    mode: "dark",
  },
  {
    id: "nebula",
    name: "Nebula",
    description: "Violet and magenta dust across a cosmic violet-black sky",
    swatch: "linear-gradient(135deg, #0B0716 0%, #221546 55%, #F472B6 100%)",
    mode: "dark",
  },
  {
    id: "cyber",
    name: "Cyber",
    description: "High-contrast neon cyan and magenta on terminal black",
    swatch: "linear-gradient(135deg, #030509 0%, #0A1C2C 55%, #22F7DD 100%)",
    mode: "dark",
  },
  {
    id: "nord",
    name: "Nord",
    description: "Muted blue-grey frost with soft arctic accents",
    swatch: "linear-gradient(135deg, #2E3440 0%, #3B4252 55%, #88C0D0 100%)",
    mode: "dark",
  },
  {
    id: "paper",
    name: "Paper",
    description: "Clean warm daylight for reading and daylight work",
    swatch: "linear-gradient(135deg, #F4F1EA 0%, #DCD6C8 55%, #0284C7 100%)",
    mode: "light",
  },
] as const;

const THEME_ID_SET: ReadonlySet<string> = new Set(
  THEMES.map((theme) => theme.id),
);

/** Type guard: true only for exact registry ids (case-sensitive). */
export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === "string" && THEME_ID_SET.has(value);
}

/**
 * Coerce arbitrary storage/URL input to a valid theme id. Junk input
 * (null, numbers, unknown strings) falls back to the default theme.
 */
export function normalizeThemeId(value: unknown): ThemeId {
  return isThemeId(value) ? value : DEFAULT_THEME_ID;
}
