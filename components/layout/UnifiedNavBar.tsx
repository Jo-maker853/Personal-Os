"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Activity, Check, OctagonX, Palette } from "lucide-react";
import { controlFetch } from "@/lib/control-fetch";
import { DEFAULT_THEME_ID, normalizeThemeId, THEMES, THEME_STORAGE_KEY, type ThemeId } from "@/lib/theme-registry";
export interface UnifiedNavBarProps { onPanicTriggered?: () => void; customStatus?: string }
const routes = [["/", "Brief"], ["/work", "Work"], ["/intelligence", "Industry"], ["/jarvis", "Jarvis"], ["/computer-use", "Computer Use"], ["/remote", "Remote"]];

// localStorage-backed theme store: React subscribes via useSyncExternalStore so
// the picker never reads or mutates external systems during render. SSR uses
// the default snapshot; hydration then adopts the persisted value cleanly.
const themeStoreListeners = new Set<() => void>();
function subscribeToThemeStore(listener: () => void): () => void {
  themeStoreListeners.add(listener);
  window.addEventListener("storage", listener);
  return () => { themeStoreListeners.delete(listener); window.removeEventListener("storage", listener); };
}
function getThemeSnapshot(): ThemeId {
  try { return normalizeThemeId(window.localStorage.getItem(THEME_STORAGE_KEY)); } catch { return DEFAULT_THEME_ID; }
}
function notifyThemeStore(): void { for (const listener of themeStoreListeners) listener(); }

export function UnifiedNavBar({ onPanicTriggered }: UnifiedNavBarProps) {
 const pathname = usePathname(); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
 const theme = useSyncExternalStore(subscribeToThemeStore, getThemeSnapshot, () => DEFAULT_THEME_ID);
 const themeDetailsRef = useRef<HTMLDetailsElement | null>(null);
 // Sync React state → external DOM (the before-paint script in app/layout.tsx
 // has already applied the same value; this keeps later switches in step).
 useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
 // Close the theme popover on Escape (returning focus to its summary) and on outside pointer-down.
 useEffect(() => {
  const details = themeDetailsRef.current;
  if (!details) return;
  function onKeydown(event: KeyboardEvent) {
   if (event.key === "Escape" && details?.open) { details.open = false; details.querySelector("summary")?.focus(); }
  }
  function onPointerDown(event: PointerEvent) {
   if (details?.open && event.target instanceof Node && !details.contains(event.target)) details.open = false;
  }
  document.addEventListener("keydown", onKeydown);
  document.addEventListener("pointerdown", onPointerDown);
  return () => { document.removeEventListener("keydown", onKeydown); document.removeEventListener("pointerdown", onPointerDown); };
 }, []);
 function selectTheme(id: ThemeId) {
  try { window.localStorage.setItem(THEME_STORAGE_KEY, id); } catch { /* storage unavailable (private mode etc.) — session-only theme */ }
  notifyThemeStore();
  if (themeDetailsRef.current) themeDetailsRef.current.open = false;
 }
 const activeTheme = THEMES.find((entry) => entry.id === theme) ?? THEMES[0];
 async function panic() {
  if (!window.confirm("Stop active workers and request emergency lockdown. Continue?")) return;
  setBusy(true); setError("");
  try { const response = await controlFetch("/api/operations/panic", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason: "Operator emergency stop" }) });
   if (!response.ok) throw new Error("Emergency stop was not confirmed by the server. Use Stop session to revoke device access.");
   setError("Emergency stop acknowledged by the server."); onPanicTriggered?.();
  } catch(e) { setError(e instanceof Error ? e.message : "Could not request emergency stop"); } finally { setBusy(false); }
 }
 return <header className="unified-header"><div className="unified-nav"><Link href="/" className="unified-brand"><Activity size={21} /><span>AGENTIC <b>OS</b></span></Link><nav aria-label="Main navigation">{routes.map(([href, label]) => <Link key={href} href={href} aria-current={pathname === href ? "page" : undefined}>{label}</Link>)}</nav><details className="unified-more"><summary>More</summary><div>{[["/missions", "Missions"], ["/operations", "Operations"], ["/codex", "Codex Studio"], ["/expenses", "Expenses"], ["/media", "Media"]].map(([href,label]) => <Link key={href} href={href}>{label}</Link>)}</div></details><details className="unified-theme" ref={themeDetailsRef}><summary aria-label={`Theme: ${activeTheme.name}. Change theme`}><Palette size={15} aria-hidden="true" /><span className="theme-swatch" style={{ background: activeTheme.swatch }} aria-hidden="true" /><span className="unified-theme-name">{activeTheme.name}</span></summary><div className="unified-theme-menu" role="listbox" aria-label="Theme">{THEMES.map((entry) => <button key={entry.id} type="button" role="option" aria-selected={entry.id === theme} className={entry.id === theme ? "unified-theme-option is-active" : "unified-theme-option"} onClick={() => selectTheme(entry.id)}><span className="theme-swatch" style={{ background: entry.swatch }} aria-hidden="true" /><span className="unified-theme-option-text"><strong>{entry.name}</strong><small>{entry.description}</small></span>{entry.id === theme && <Check size={15} className="unified-theme-check" aria-hidden="true" />}</button>)}</div></details><button className="unified-panic" onClick={() => void panic()} disabled={busy} title="Request emergency stop"><OctagonX size={16} /><span>Stop workers</span></button></div>{error && <p className="unified-status" role="status">{error}</p>}</header>;
}
