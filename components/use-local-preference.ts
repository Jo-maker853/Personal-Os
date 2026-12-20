"use client";
import { useCallback, useEffect, useState } from "react";

// Preferences only. Never use browser storage for credentials or control grants.
export function useLocalPreference<T>(key: string, fallback: T, normalize: (value: unknown) => T) {
  const [value, setValue] = useState<T>(fallback);
  useEffect(() => {
    try {
      const saved = localStorage.getItem(key);
      // Hydrate after mount to keep server and client output identical.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (saved) setValue(normalize(JSON.parse(saved)));
    } catch { /* Storage can be unavailable in private browsing. */ }
  }, [key, normalize]);
  const update = useCallback((next: T) => {
    setValue(next);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* In-memory fallback. */ }
  }, [key]);
  return [value, update] as const;
}
