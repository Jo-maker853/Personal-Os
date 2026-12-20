"use client";
import { controlFetch } from "@/lib/control-fetch";
import {
  MOTOR_PROFILE_DESCRIPTIONS,
  MOTOR_PROFILE_LABELS,
  MOTOR_PROFILES,
  defaultMotorPreferences,
  type MotorMotionProfile,
  type MotorPreferences,
} from "@/lib/motor-preferences";
import { Hand, Loader2, MousePointer2, RotateCcw, Save } from "lucide-react";
import React, { useCallback, useEffect, useState } from "react";
import styles from "./system-console.module.css";

/**
 * Motor Control deck — tunes how Jarvis's OWN mouse & keyboard behave on the
 * real device: cursor travel style, click timing, wheel feel, typing rhythm,
 * and the pace between actions. Saved tuning applies to every real input path
 * (chat commands, missions, taught skills) on the next action.
 */

type SaveState = "idle" | "saving" | "saved" | "error";

const SLIDERS: Array<{
  key: keyof MotorPreferences;
  label: string;
  min: number;
  max: number;
  step: number;
  format?: (v: number) => string;
}> = [
  { key: "moveSpeed", label: "Cursor speed", min: 1, max: 10, step: 1, format: (v) => (v >= 9 ? "instant-ish" : v <= 2 ? "cinematic" : `${v}/10`) },
  { key: "preClickDelayMs", label: "Click settle", min: 0, max: 500, step: 10, format: (v) => `${v} ms` },
  { key: "doubleClickGapMs", label: "Double-click gap", min: 60, max: 400, step: 10, format: (v) => `${v} ms` },
  { key: "scrollNotches", label: "Scroll strength", min: 1, max: 12, step: 1, format: (v) => `${v} notches` },
  { key: "scrollStepDelayMs", label: "Scroll smoothness", min: 5, max: 120, step: 1, format: (v) => `${v} ms/notch` },
  { key: "typingWpm", label: "Typing speed", min: 120, max: 1400, step: 20, format: (v) => `${v} WPM` },
  { key: "paceGapMs", label: "Action pacing", min: 50, max: 2000, step: 25, format: (v) => `${v} ms gap` },
  { key: "dragSpeed", label: "Drag speed", min: 1, max: 10, step: 1, format: (v) => `${v}/10` },
];

export function MotorPreferencesDeck() {
  const [prefs, setPrefs] = useState<MotorPreferences>(defaultMotorPreferences);
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/control/preferences");
      if (res.ok) {
        const data = (await res.json()) as { preferences?: MotorPreferences };
        if (data.preferences) setPrefs(data.preferences);
      }
    } catch {
      // Deck stays on defaults; saving will surface any real problem.
    } finally {
      setLoading(false);
      setDirty(false);
    }
  }, []);

  useEffect(() => {
    const kickoff = setTimeout(() => void load(), 0);
    return () => clearTimeout(kickoff);
  }, [load]);

  const update = <K extends keyof MotorPreferences>(key: K, value: MotorPreferences[K]) => {
    setPrefs((prev) => ({ ...prev, [key]: value }));
    setDirty(true);
    setSaveState("idle");
  };

  const save = async (body: Record<string, unknown>) => {
    setSaveState("saving");
    setError(null);
    try {
      const res = await controlFetch("/api/control/preferences", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; preferences?: MotorPreferences };
      if (!res.ok || data.ok === false) {
        setSaveState("error");
        setError(data.error || "Saving failed.");
        return;
      }
      if (data.preferences) setPrefs(data.preferences);
      setSaveState("saved");
      setDirty(false);
      setTimeout(() => setSaveState("idle"), 2500);
    } catch {
      setSaveState("error");
      setError("The preferences endpoint is unreachable.");
    }
  };

  return (
    <section className={styles.deck}>
      <div className={styles.deckTitleRow}>
        <h2 className={styles.deckTitle}><Hand size={15} /> Motor Control</h2>
        <span className={styles.deckNote}>{loading ? "Loading…" : dirty ? "Unsaved changes" : "Jarvis's own mouse & keyboard"}</span>
      </div>

      <div className={styles.btnRow} role="radiogroup" aria-label="Cursor motion profile">
        {MOTOR_PROFILES.map((profile: MotorMotionProfile) => (
          <button
            key={profile}
            type="button"
            className={styles.smallBtn}
            style={prefs.motionProfile === profile ? { outline: "2px solid currentColor" } : undefined}
            onClick={() => update("motionProfile", profile)}
            title={MOTOR_PROFILE_DESCRIPTIONS[profile]}
          >
            {MOTOR_PROFILE_LABELS[profile]}
          </button>
        ))}
      </div>
      <p className={styles.deckNote}>{MOTOR_PROFILE_DESCRIPTIONS[prefs.motionProfile]}</p>

      <div className={styles.motorGrid}>
        {SLIDERS.map((slider) => (
          <label key={slider.key} className={styles.motorRow} title={`Adjust ${slider.label}`}>
            <span className={styles.motorLabel}>{slider.label}</span>
            <input
              type="range"
              className={styles.volumeSlider}
              min={slider.min}
              max={slider.max}
              step={slider.step}
              value={prefs[slider.key] as number}
              onChange={(e) => update(slider.key, Number(e.target.value) as never)}
            />
            <span className={styles.volumeValue}>{slider.format ? slider.format(prefs[slider.key] as number) : String(prefs[slider.key])}</span>
          </label>
        ))}
        <label className={styles.motorRow}>
          <span className={styles.motorLabel}><MousePointer2 size={12} /> Smooth wheel</span>
          <input type="checkbox" checked={prefs.smoothScroll} onChange={(e) => update("smoothScroll", e.target.checked)} />
          <span className={styles.volumeValue}>{prefs.smoothScroll ? "on" : "batch"}</span>
        </label>
        <label className={styles.motorRow}>
          <span className={styles.motorLabel}><Hand size={12} /> Natural typing</span>
          <input type="checkbox" checked={prefs.naturalTyping} onChange={(e) => update("naturalTyping", e.target.checked)} />
          <span className={styles.volumeValue}>{prefs.naturalTyping ? "rhythm" : "instant"}</span>
        </label>
      </div>

      {error && <p className={styles.notice}>⚠ {error}</p>}

      <div className={styles.btnRow}>
        <button
          type="button"
          className={styles.smallBtn}
          onClick={() => void save(prefs)}
          disabled={saveState === "saving" || !dirty}
        >
          {saveState === "saving" ? <Loader2 size={13} className={styles.spin} /> : <Save size={13} />}
          {saveState === "saved" ? "Saved ✓" : saveState === "saving" ? "Saving…" : "Save tuning"}
        </button>
        <button type="button" className={styles.smallBtn} onClick={() => void save({ action: "reset" })} disabled={saveState === "saving"}>
          <RotateCcw size={13} /> Reset
        </button>
      </div>
    </section>
  );
}
