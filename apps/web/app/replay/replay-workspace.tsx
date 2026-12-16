"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { WorkspacePage } from "../workspace-page";
import { resolveApiUrl } from "@blocksignal/config";

type Period = { date: string; start_ms: number; end_ms: number; events: number };
type Event = { bucket: number; event_kind: string; tx_type: string; fee_band: string; event_count: number; included_count: number; unknown_count: number; ambiguous_count: number };
type Block = { timestamp_ms: number; block_number: number; observed_transactions: number; chain_count: number };
const base = resolveApiUrl(process.env.NEXT_PUBLIC_API_URL);
const HOUR = 3_600_000;

async function get<T>(path: string): Promise<T> {
  const response = await fetch(`${base}${path}`);
  if (!response.ok) throw new Error(response.status === 503 ? "Replay analytics are unavailable. Build the indexed analytics store and restart the API." : `Replay request failed (${response.status}).`);
  return response.json() as Promise<T>;
}

function utc(ms: number) { return new Date(ms).toISOString().slice(11, 16) + " UTC"; }

export function ReplayWorkspace() {
  const [periods, setPeriods] = useState<Period[]>([]);
  const [period, setPeriod] = useState<Period>();
  const [cursor, setCursor] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [playing, setPlaying] = useState(false);
  const [types, setTypes] = useState<string[]>([]);
  const [kinds, setKinds] = useState<string[]>(["arrival", "inclusion"]);
  const [events, setEvents] = useState<Event[]>([]);
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [error, setError] = useState("");
  const canvas = useRef<HTMLCanvasElement>(null);
  const windowEnd = Math.min(cursor + 6 * HOUR, period?.end_ms ?? cursor + 6 * HOUR);

  useEffect(() => { get<{ rows: Period[] }>("/api/v1/replay/periods").then(({ rows }) => { setPeriods(rows); if (rows[0]) { setPeriod(rows[0]); setCursor(rows[0].start_ms); } }).catch((e: Error) => setError(e.message)); }, []);
  useEffect(() => {
    if (!period) return;
    const params = new URLSearchParams({ start_ms: String(cursor), end_ms: String(Math.max(cursor + 60_000, windowEnd)), limit: "5000" });
    if (types.length) params.set("tx_type", types.join(","));
    if (kinds.length) params.set("event", kinds.join(","));
    setError("");
    Promise.all([get<{ rows: Event[] }>(`/api/v1/replay/events?${params}`), get<{ rows: Block[] }>(`/api/v1/replay/blocks?start_ms=${cursor}&end_ms=${Math.max(cursor + 60_000, windowEnd)}&limit=5000`)]).then(([eventData, blockData]) => { setEvents(eventData.rows); setBlocks(blockData.rows); }).catch((e: Error) => setError(e.message));
  }, [period, cursor, windowEnd, types, kinds]);
  useEffect(() => {
    if (!playing || !period) return;
    const timer = window.setInterval(() => setCursor((at) => at + 60_000 * speed >= period.end_ms ? period.start_ms : at + 60_000 * speed), 500);
    return () => window.clearInterval(timer);
  }, [playing, period, speed]);
  const feeBands = useMemo(() => events.filter((e) => e.event_kind === "arrival").reduce<Record<string, number>>((all, e) => { all[e.fee_band] = (all[e.fee_band] ?? 0) + e.event_count; return all; }, {}), [events]);
  const outcomes = useMemo(() => events.filter((e) => e.event_kind === "arrival").reduce((all, e) => ({ included: all.included + e.included_count, unknown: all.unknown + e.unknown_count, ambiguous: all.ambiguous + e.ambiguous_count }), { included: 0, unknown: 0, ambiguous: 0 }), [events]);
  useEffect(() => {
    const element = canvas.current; if (!element) return;
    const ratio = window.devicePixelRatio || 1, width = element.clientWidth;
    element.width = width * ratio; element.height = 220 * ratio;
    const ctx = element.getContext("2d"); if (!ctx) return;
    ctx.scale(ratio, ratio); ctx.clearRect(0, 0, width, 220);
    const arrivals = events.filter((e) => e.event_kind === "arrival"), inclusions = events.filter((e) => e.event_kind === "inclusion");
    const peak = Math.max(1, ...events.map((e) => e.event_count));
    for (const [rows, color, offset] of [[arrivals, "#37cda0", 0], [inclusions, "#e8b45b", 1]] as const) for (const row of rows) {
      const x = (row.bucket - cursor) / Math.max(1, windowEnd - cursor) * width, height = row.event_count / peak * 170;
      ctx.fillStyle = color; ctx.globalAlpha = 0.75; ctx.fillRect(x, 190 - height - offset * 2, Math.max(2, width / 360), height);
    }
    ctx.globalAlpha = 1;
  }, [events, cursor, windowEnd]);

  const changePeriod = (date: string) => { const next = periods.find((p) => p.date === date); if (next) { setPeriod(next); setCursor(next.start_ms); setPlaying(false); } };
  const toggleType = (type: string) => setTypes((current) => current.includes(type) ? current.filter((item) => item !== type) : [...current, type]);
  const toggleKind = (kind: string) => setKinds((current) => current.includes(kind) ? current.filter((item) => item !== kind) : [...current, kind]);

  return <WorkspacePage title="Historical replay"><section className="reference-card replay-card">
    <div className="replay-header"><div><span className="mini-label">ARCHIVE OBSERVATIONS · UTC</span><h2>Replay recorded transaction activity</h2><p>Explore arrival records, reported block inclusions and fee-cap bands across the indexed archive.</p></div><label>Date <select aria-label="Replay date" value={period?.date ?? ""} onChange={(e) => changePeriod(e.target.value)}>{periods.map((p) => <option key={p.date} value={p.date}>{p.date} · {p.events.toLocaleString()} events</option>)}</select></label></div>
    {error && <p role="alert" className="replay-error">{error}</p>}{!periods.length && !error && <p>Loading available archive dates…</p>}
    {period && <>
      <div className="replay-controls"><button onClick={() => setPlaying(!playing)}>{playing ? "Pause" : "Play"}</button><button aria-label="Step back one minute" onClick={() => setCursor(Math.max(period.start_ms, cursor - 60_000))}>−1 min</button><button aria-label="Step forward one minute" onClick={() => setCursor(Math.min(period.end_ms - 60_000, cursor + 60_000))}>+1 min</button><label>Speed <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>{[1, 2, 4, 8].map((n) => <option key={n} value={n}>{n}×</option>)}</select></label><span>Window: {utc(cursor)} – {utc(windowEnd)}</span></div>
      <label className="replay-scrubber">Timeline <input aria-label="Replay timeline" type="range" min={period.start_ms} max={Math.max(period.start_ms, period.end_ms - 60_000)} step={60_000} value={cursor} onChange={(e) => { setCursor(Number(e.target.value)); setPlaying(false); }} /></label>
      <div className="replay-filters"><strong>Events</strong>{[["arrival", "Arrivals"], ["inclusion", "Inclusions"]].map(([kind, label]) => <label key={kind}><input type="checkbox" checked={kinds.includes(kind)} onChange={() => toggleKind(kind)} />{label}</label>)}<strong>Transaction types</strong>{[["0", "Legacy"], ["1", "Access list"], ["2", "Dynamic fee"], ["3", "Blob"], ["unknown", "Unknown"]].map(([type, label]) => <label key={type}><input type="checkbox" checked={types.includes(type)} onChange={() => toggleType(type)} />{label}</label>)}<span>Event counts are grouped by minute and fee band.</span></div>
      <div className="replay-legend"><span><i className="arrival-dot" /> Recorded arrivals</span><span><i className="inclusion-dot" /> Reported inclusions</span><span>Y: records per minute · X: UTC time</span></div><canvas ref={canvas} className="replay-canvas" role="img" aria-label={`Recorded arrivals and reported inclusions from ${utc(cursor)} to ${utc(windowEnd)}. ${events.length} aggregated groups.`} />
      <div className="replay-summary"><div><span>ARRIVAL RECORDS</span><strong>{events.filter((e) => e.event_kind === "arrival").reduce((n, e) => n + e.event_count, 0).toLocaleString()}</strong></div><div><span>INCLUSION RECORDS</span><strong>{events.filter((e) => e.event_kind === "inclusion").reduce((n, e) => n + e.event_count, 0).toLocaleString()}</strong></div><div><span>REPORTED BLOCKS</span><strong>{blocks.length.toLocaleString()}</strong></div></div>
      <div className="replay-bottom"><div><h3>Arrival fee-cap bands</h3><ul>{Object.entries(feeBands).sort(([a], [b]) => a.localeCompare(b)).map(([band, count]) => <li key={band}><span>{band.replaceAll("_", " ")}</span><b>{count.toLocaleString()}</b><i className="replay-band" style={{ width: `${Math.max(2, count / Math.max(1, ...Object.values(feeBands)) * 100)}%` }} /></li>)}</ul><h3>Recorded outcome labels</h3><ul><li>Included records <b>{outcomes.included.toLocaleString()}</b></li><li>Unknown outcome <b>{outcomes.unknown.toLocaleString()}</b></li><li>Ambiguous delay <b>{outcomes.ambiguous.toLocaleString()}</b></li></ul></div><div><h3>Reported blocks in this window</h3><label>Jump to block <select aria-label="Jump to reported block" defaultValue="" onChange={(e) => { const block = blocks.find((b) => String(b.block_number) === e.target.value); if (block) setCursor(block.timestamp_ms); }}><option value="">Select a reported block</option>{blocks.map((b) => <option key={`${b.timestamp_ms}-${b.block_number}`} value={b.block_number}>#{b.block_number.toLocaleString()} · {utc(b.timestamp_ms)} · {b.observed_transactions} records</option>)}</select></label><p>{blocks.reduce((sum, b) => sum + b.observed_transactions, 0).toLocaleString()} archived transaction records associated with {blocks.length} reported blocks.</p></div></div>
      <p className="replay-caveat">This view replays records from the collected archive. Arrival time is when a record was observed; inclusion time is reported block metadata. Repeated observations are counted as records. The archive does not contain complete point-in-time network snapshots or pending-transaction states, so this is not a reconstruction of the global mempool or a measure of inclusion probability. Fee bands use the recorded priority-fee field; missing values are shown as unknown.</p>
    </>}
  </section></WorkspacePage>;
}
