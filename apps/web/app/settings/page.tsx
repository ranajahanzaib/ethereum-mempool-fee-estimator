"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { defaultPreferences, parsePreferences, type Preferences } from "../../lib/preferences";
import { usePreferences } from "../preferences-provider";
import { WorkspacePage } from "../workspace-page";

export default function Settings() {
  const { preferences, ready, update } = usePreferences();
  const [draft, setDraft] = useState<Preferences>(defaultPreferences);
  const [message, setMessage] = useState("");
  const previousPreferences = useRef<Preferences | null>(null);
  useEffect(() => {
    if (!ready) return;
    const previous = previousPreferences.current;
    if (previous === null) setDraft(preferences);
    else setDraft((current) => {
      const next = { ...current };
      for (const key of Object.keys(preferences) as (keyof Preferences)[]) {
        if (current[key] === previous[key]) Object.assign(next, { [key]: preferences[key] });
      }
      return next;
    });
    previousPreferences.current = preferences;
  }, [ready, preferences]);
  function change<K extends keyof Preferences>(key: K, value: Preferences[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
    setMessage("");
  }
  function save(event: FormEvent) {
    event.preventDefault();
    const checked = parsePreferences(draft);
    for (const key of ["baseFeeWei", "maxFeeWei", "priorityFeeWei", "gasPriceWei"] as const) {
      if (checked[key] !== draft[key]) {
        setMessage("Enter unsigned wei values within the uint256 limit.");
        return;
      }
    }
    update(checked);
    setMessage("Preferences saved on this device.");
  }
  return (
    <WorkspacePage title="Settings">
      <p className="reference-lead">Preferences are stored in this browser and can be changed at any time.</p>
      <form className="settings-form" onSubmit={save}>
        <fieldset><legend>Display</legend>
          <label>Theme<select value={draft.theme} onChange={(e) => change("theme", e.target.value as Preferences["theme"])}><option value="dark">Dark</option><option value="light">Light</option></select></label>
          <label>Fee units<select value={draft.feeUnit} onChange={(e) => change("feeUnit", e.target.value as Preferences["feeUnit"])}><option value="wei">Wei</option><option value="gwei">Gwei</option></select></label>
          <label>Time display<select value={draft.timeDisplay} onChange={(e) => change("timeDisplay", e.target.value as Preferences["timeDisplay"])}><option value="utc">UTC</option><option value="local">Local time</option></select></label>
          <label>Chart density<select value={draft.chartDensity} onChange={(e) => change("chartDensity", e.target.value as Preferences["chartDensity"])}><option value="comfortable">Comfortable</option><option value="compact">Compact</option></select></label>
          <label className="check-label"><input type="checkbox" checked={draft.reducedMotion} onChange={(e) => change("reducedMotion", e.target.checked)} /> Reduce motion</label>
        </fieldset>
        <fieldset><legend>Prediction defaults</legend>
          <label>Default horizon<select value={draft.horizon} onChange={(e) => change("horizon", Number(e.target.value) as Preferences["horizon"])}>{[12, 30, 60, 120].map((n) => <option key={n} value={n}>{n} seconds</option>)}</select></label>
          <label>Transaction type<select value={draft.transactionType} onChange={(e) => change("transactionType", e.target.value as Preferences["transactionType"])}><option value="dynamic">EIP-1559</option><option value="legacy">Legacy</option></select></label>
          {([["baseFeeWei", "Base fee"], ["maxFeeWei", "Max fee"], ["priorityFeeWei", "Priority fee"], ["gasPriceWei", "Legacy gas price"]] as const).map(([key, label]) => (
            <label key={key}>{label} (wei)<input inputMode="numeric" value={draft[key]} onChange={(e) => change(key, e.target.value)} placeholder="No default" /></label>
          ))}
          <label>Dataset mode<select value={draft.datasetMode} onChange={() => change("datasetMode", "historical")}><option value="historical">Historical</option></select></label>
          <p>Historical mode is the only configured dataset mode. No validated model is available to select.</p>
        </fieldset>
        <fieldset><legend>Replay and export</legend>
          <label>Replay speed<select value={draft.replaySpeed} onChange={(e) => change("replaySpeed", Number(e.target.value) as Preferences["replaySpeed"])}>{[1, 2, 4, 8].map((n) => <option key={n} value={n}>{n}×</option>)}</select></label>
          <label>Replay start<select value={draft.replayStart} onChange={(e) => change("replayStart", e.target.value as Preferences["replayStart"])}><option value="latest">Latest observation</option><option value="earliest">Earliest observation</option></select></label>
          <label>CSV delimiter<select value={draft.csvDelimiter} onChange={(e) => change("csvDelimiter", e.target.value as Preferences["csvDelimiter"])}><option value=",">Comma</option><option value=";">Semicolon</option></select></label>
          <label className="check-label"><input type="checkbox" checked={draft.csvHeader} onChange={(e) => change("csvHeader", e.target.checked)} /> Include CSV header</label>
          <p>Replay defaults are saved for the historical replay workspace.</p>
        </fieldset>
        <div className="settings-actions"><button type="submit">Save preferences</button><button type="button" onClick={() => { setDraft({ ...defaultPreferences }); setMessage("Defaults restored in the form. Save to apply."); }}>Restore defaults</button></div>
        <p role="status">{message}</p>
      </form>
    </WorkspacePage>
  );
}
