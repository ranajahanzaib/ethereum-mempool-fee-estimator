"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { defaultPreferences, parsePreferences, preferenceKey, type Preferences } from "../lib/preferences";

const Context = createContext<{
  preferences: Preferences;
  ready: boolean;
  update: (next: Partial<Preferences>) => void;
} | null>(null);

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [preferences, setPreferences] = useState(defaultPreferences);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    function read() {
      try {
        setPreferences(parsePreferences(JSON.parse(localStorage.getItem(preferenceKey) ?? "null")));
      } catch { setPreferences({ ...defaultPreferences }); }
      setReady(true);
    }
    read();
    function onStorage(event: StorageEvent) { if (event.key === preferenceKey || event.key === null) read(); }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = preferences.theme;
    document.documentElement.dataset.density = preferences.chartDensity;
    document.documentElement.dataset.reducedMotion = String(preferences.reducedMotion);
  }, [preferences]);
  function update(next: Partial<Preferences>) {
    setPreferences((current) => {
      const updated = parsePreferences({ ...current, ...next });
      try { localStorage.setItem(preferenceKey, JSON.stringify(updated)); } catch { /* Storage may be disabled. */ }
      return updated;
    });
  }
  return <Context.Provider value={{ preferences, ready, update }}>{children}</Context.Provider>;
}

export function usePreferences() {
  const context = useContext(Context);
  if (!context) throw new Error("PreferencesProvider is required");
  return context;
}
