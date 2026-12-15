"use client";

import { useState } from "react";
import type { CoverageData, Partition } from "../../lib/coverage";
import { usePreferences } from "../preferences-provider";
import { useWorkspaceWindow } from "../workspace-shell";
import { filterWindow } from "../../lib/workspace-navigation";

const number = (n: number | null | undefined) => n == null ? "Unavailable" : n.toLocaleString("en-US");
const rate = (n: number | null | undefined, total: number | null | undefined) =>
  n == null || !total ? "Unavailable" : (100 * n / total).toFixed(2) + "%";
function state(p: Partition) {
  if (p.processing === "normalized") return "normalized";
  if (p.status === "missing" || p.status === "not recorded") return "missing";
  return p.status === "downloaded" || p.status === "imported" ? "acquired" : "missing";
}
function timestamp(value: string | null, local: boolean) {
  if (!value) return "Unavailable";
  const time = new Date(value);
  if (!Number.isFinite(time.getTime())) return "Unavailable";
  return local ? time.toLocaleString() : time.toISOString().replace("T", " ").replace(".000Z", " UTC").replace(/Z$/, " UTC");
}

export function CoverageView({ data }: { data: CoverageData }) {
  const { preferences, ready } = usePreferences();
  const { window } = useWorkspaceWindow();
  const partitions = filterWindow(data.partitions, window);
  const [source, setSource] = useState("");
  const [selected, setSelected] = useState(partitions.at(-1)?.date ?? "");
  const activeDate = partitions.some((p) => p.date === selected) ? selected : partitions.at(-1)?.date ?? "";
  const item = partitions.find((p) => p.date === activeDate);
  const months = new Map<string, Partition[]>();
  for (const p of partitions) {
    const month = p.date.slice(0, 7);
    months.set(month, [...(months.get(month) ?? []), p]);
  }
  const normalized = partitions.filter((p) => state(p) === "normalized");
  const sum = (field: "rows" | "included" | "unknown" | "ambiguous") => {
    const values = normalized.map((p) => p[field]).filter((n): n is number => n !== null);
    return values.length ? values.reduce((a, b) => a + b, 0) : null;
  };
  const rows = sum("rows");
  const quality = item?.quality;
  const sourceValues = [...new Set(partitions.flatMap((p) => Object.keys(p.quality?.source_values ?? {})))].sort();
  const qualityDays = normalized.filter((p) => p.quality !== null);
  const distinct = qualityDays.length ? qualityDays.reduce((n, p) => n + (p.quality?.unique_hashes ?? 0), 0) : null;
  return (
    <div className="reference-stack">
      {data.warnings.map((warning) => <p className="reference-warning" key={warning} role="status">{warning}</p>)}
      <section className="reference-card">
        <h2>Dataset coverage</h2>
        <p>{data.source} · Archive availability is limited to the published source manifest.</p>
        <div className="metric-grid">
          {[["Normalized days", number(normalized.length)], ["Calendar days", number(partitions.length)],
            ["Observation rows", number(rows)], ["Missing days", number(partitions.filter((p) => state(p) === "missing").length)],
            ["Included metadata", number(sum("included"))], ["Unknown outcomes", number(sum("unknown"))],
            ["Timing ambiguous", rate(sum("ambiguous"), rows)], ["Daily distinct hashes", number(distinct)], ["Censoring rate", "Unavailable"]].map(([label, value]) =>
            <div className="metric" key={label}><small>{label}</small><strong>{value}</strong></div>)}
        </div>
        <p className="reference-note">Counts sum available normalized partition records. Daily distinct hashes sum per-partition counts and may repeat across days. Unknown outcomes do not establish censoring. Reported block metadata does not establish canonical enrichment.</p>
      </section>
      <section className="reference-card">
        <h2>Coverage calendar</h2>
        <p>Select a day to inspect its manifest. N marks normalized, A acquired, and M missing or unrecorded.</p>
        <div className="calendar-months">
          {[...months].map(([month, days]) => (
            <div className="calendar-month" key={month}><h3>{month}</h3>
              <div className="calendar-grid">
                {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => <small key={i}>{d}</small>)}
                {Array.from({ length: (new Date(days[0].date + "T00:00:00Z").getUTCDay() + 6) % 7 }, (_, i) => <span key={i} />)}
                {days.map((p) => <button key={p.date} className={`day-cell ${state(p)}`} aria-pressed={activeDate === p.date}
                  aria-label={`${p.date}: ${state(p)}`} onClick={() => setSelected(p.date)}>{p.date.slice(-2)}<small>{state(p)[0].toUpperCase()}</small></button>)}
              </div>
            </div>
          ))}
        </div>
        {!partitions.length && <p>No coverage dates are available.</p>}
      </section>
      <section className="reference-card">
        <h2>Source availability timeline</h2>
        <p>Each segment represents an archive day. Availability does not establish complete source coverage.</p>
        <label className="reference-label">Timeline source<select value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="">Archive availability</option>
          {sourceValues.map((value) => <option key={value} value={value}>Reported value: {value}</option>)}
        </select></label>
        {!sourceValues.length && <p className="reference-note">Per-observation source values are unavailable in the current quality snapshot.</p>}
        <div className="source-timeline" aria-label="Source availability by day">
          {partitions.map((p) => {
            const status = source ? (!p.quality || p.quality.source_values[source] == null ? "missing" : "normalized") : state(p);
            const description = source ? (!p.quality || p.quality.source_values[source] == null ? "value not listed" : `${number(p.quality.source_values[source])} observations`) : status;
            return <button key={p.date} className={`timeline-cell ${status}`} title={`${p.date}: ${description}`}
              aria-label={`${p.date}: ${description}`} aria-pressed={activeDate === p.date} onClick={() => setSelected(p.date)} />;
          })}
        </div>
        <a href="https://mempool-dumpster.flashbots.net/ethereum/mainnet/" target="_blank" rel="noreferrer">Flashbots source index ↗</a>
      </section>
      <section className="reference-card">
        <h2>Partition and manifest inspector</h2>
        {item ? <>
          <label className="reference-label">Partition date<select value={activeDate} onChange={(e) => setSelected(e.target.value)}>
            {[...partitions].reverse().map((p) => <option key={p.date} value={p.date}>{p.date}</option>)}
          </select></label>
          <dl className="inspector">
            {[
              ["Archive status", item.status], ["Processing", item.processing], ["Validation", item.validation],
              ["Archive", item.fileName ?? "Unavailable"], ["SHA-256", item.sha256 ?? "Unavailable"],
              ["Schema fingerprint", item.schema ?? "Unavailable"], ["Schema changed", item.schemaChanged ? "Yes" : "No change recorded"],
              ["Downloaded", timestamp(item.downloadedAt, ready && preferences.timeDisplay === "local")],
              ["Rows", number(item.rows)], ["Duplicates removed during normalization", number(item.duplicatesRemoved)], ["Included", number(item.included)], ["Unknown outcome", number(item.unknown)],
              ["Timing ambiguous", number(item.ambiguous)],
            ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
          </dl>
          {item.sourceUrl && <a href={item.sourceUrl} target="_blank" rel="noreferrer">Source archive ↗</a>}
          <h3>Partition quality</h3>
          {quality ? <>
            <p>Quality snapshot {timestamp(data.qualityGeneratedAt, ready && preferences.timeDisplay === "local")}. Rebuild after changing normalized partitions.</p>
            <dl className="inspector">
              {[["Distinct hashes", number(quality.unique_hashes)], ["Duplicate hash rows", number(quality.duplicate_hash_rows)],
                ["Reported block metadata", rate(quality.reported_blocks, quality.rows)],
                ["Negative delays", rate(quality.negative_delays, quality.rows)],
                ...Object.entries(quality.missing_features).map(([k, n]) => [`Missing ${k}`, rate(n, quality.rows)]),
                ...Object.entries(quality.transaction_types).map(([k, n]) => [`Transaction type ${k}`, number(n)]),
                ...Object.entries(quality.source_values).map(([k, n]) => [`Reported source value: ${k}`, number(n)]),
              ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
            </dl>
          </> : <p>Partition quality is unavailable. Run the coverage quality build after normalization.</p>}
        </> : <p>No partition manifest is available.</p>}
      </section>
    </div>
  );
}
