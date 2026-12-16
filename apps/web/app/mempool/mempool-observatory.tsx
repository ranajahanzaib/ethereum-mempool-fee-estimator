"use client";

import { useEffect, useRef, useState } from "react";
import { resolveApiUrl } from "@blocksignal/config";
import { WorkspacePage } from "../workspace-page";

type Period = { date: string };
type Cell = { bucket: number; fee_band: number; arrivals: number; inclusions: number; arrival_gas: number; inclusion_gas: number; arrival_gas_known: number; inclusion_gas_known: number };
type Source = { source: string; arrivals: number; inclusions: number };
type Pressure = { bucket_width_ms: number; cells: Cell[]; sources: Source[]; sources_truncated: boolean };
type Selection = { start: number; end: number; min: number; max: number };
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const bands = ["Unknown", "Zero", "< 0.001", "0.001–0.01", "0.01–0.1", "0.1–1", "1–10", "10–100", "100–1,000", "≥ 1,000"];
const base = resolveApiUrl(process.env.NEXT_PUBLIC_API_URL);

async function request<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(base + path, { signal });
  if (!response.ok) throw new Error(response.status === 503 ? "Analytics are unavailable. Build the indexed analytics store and restart the API." : `Request failed (${response.status}).`);
  return response.json() as Promise<T>;
}

function query(selection: Selection, type: string, source: string) {
  const params = new URLSearchParams({ start_ms: String(selection.start), end_ms: String(selection.end), min_band: String(selection.min), max_band: String(selection.max) });
  if (type) params.set("tx_type", type);
  if (source) params.set("source", source);
  return "/api/v1/network/pressure?" + params;
}

function time(ms: number) { return new Date(ms).toISOString().slice(11, 16); }
function number(n: number) { return Math.round(n).toLocaleString(); }

export function MempoolObservatory() {
  const [dates, setDates] = useState<string[]>([]);
  const [date, setDate] = useState("");
  const [hours, setHours] = useState(6);
  const [offset, setOffset] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [type, setType] = useState("");
  const [source, setSource] = useState("");
  const [metric, setMetric] = useState<"count" | "gas">("count");
  const [event, setEvent] = useState<"arrival" | "inclusion">("arrival");
  const [selection, setSelection] = useState<Selection | null>(null);
  const [preview, setPreview] = useState<Selection | null>(null);
  const [context, setContext] = useState<Pressure>();
  const [detail, setDetail] = useState<Pressure>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; band: number } | null>(null);
  const [size, setSize] = useState(0);
  const start = date ? Date.parse(date + "T00:00:00Z") + offset * HOUR : 0;
  const end = start + hours * HOUR;

  useEffect(() => {
    const controller = new AbortController();
    request<{ rows: Period[] }>("/api/v1/replay/periods", controller.signal).then(({ rows }) => {
      const values = rows.map((r) => r.date).reverse(); setDates(values); setDate(values[0] ?? "");
    }).catch((e: Error) => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (!date) return;
    const controller = new AbortController();
    setLoading(true); setError(""); setContext(undefined);
    request<Pressure>(query({ start, end, min: 0, max: 9 }, type, source), controller.signal)
      .then((data) => { setContext(data); setLoading(false); })
      .catch((e: Error) => { if (!controller.signal.aborted) { setError(e.message); setLoading(false); } });
    return () => controller.abort();
  }, [date, start, end, type, source]);
  useEffect(() => {
    if (!date || !selection) { setDetail(undefined); return; }
    const controller = new AbortController();
    setDetail(undefined);
    request<Pressure>(query(selection, type, source), controller.signal).then(setDetail)
      .catch((e: Error) => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [date, selection, type, source]);
  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => {
      if (offset + hours >= 24) { setPlaying(false); return; }
      setOffset(offset + 1); setSelection(null);
    }, 1500);
    return () => window.clearInterval(timer);
  }, [playing, offset, hours]);
  useEffect(() => {
    const el = canvas.current; if (!el) return;
    const observer = new ResizeObserver(() => setSize(el.clientWidth));
    observer.observe(el); return () => observer.disconnect();
  }, [date]);
  useEffect(() => {
    const el = canvas.current; if (!el || !size) return;
    const ratio = window.devicePixelRatio || 1;
    el.width = size * ratio; el.height = 300 * ratio;
    const ctx = el.getContext("2d"); if (!ctx) return;
    ctx.scale(ratio, ratio); ctx.fillStyle = "#14202b"; ctx.fillRect(0, 0, size, 300);
    const width = context?.bucket_width_ms ?? MINUTE;
    const columns = Math.ceil((end - start) / width), cw = size / columns, rh = 30;
    for (let col = 0; col < columns; col++) for (let band = 0; band < 10; band++) {
      const x = col * cw, y = (9 - band) * rh;
      ctx.strokeStyle = "#253442"; ctx.strokeRect(x, y, cw, rh);
    }
    const values = (context?.cells ?? []).map((c) => metric === "count" ? (event === "arrival" ? c.arrivals : c.inclusions) : (event === "arrival" ? c.arrival_gas : c.inclusion_gas));
    const peak = Math.max(1, ...values);
    context?.cells.forEach((cell, i) => {
      if (!values[i]) return;
      const x = (cell.bucket - start) / width * cw, y = (9 - cell.fee_band) * rh;
      const intensity = Math.sqrt(values[i] / peak);
      ctx.fillStyle = `rgba(49, 211, 169, ${0.18 + 0.82 * intensity})`;
      ctx.fillRect(x + 0.5, y + 0.5, Math.max(1, cw - 1), rh - 1);
    });
    const highlight = preview ?? selection;
    if (highlight) {
      const x = (highlight.start - start) / (end - start) * size, w = (highlight.end - highlight.start) / (end - start) * size;
      ctx.strokeStyle = "#f2c46a"; ctx.lineWidth = 2;
      ctx.strokeRect(x + 1, (9 - highlight.max) * rh + 1, w - 2, (highlight.max - highlight.min + 1) * rh - 2);
    }
  }, [context, selection, preview, size, start, end, metric, event]);

  function point(e: React.PointerEvent<HTMLCanvasElement>) {
    const rect = e.currentTarget.getBoundingClientRect(), width = context?.bucket_width_ms ?? MINUTE;
    const col = Math.max(0, Math.min(Math.ceil((end - start) / width) - 1, Math.floor((e.clientX - rect.left) / rect.width * (end - start) / width)));
    const band = Math.max(0, Math.min(9, 9 - Math.floor((e.clientY - rect.top) / rect.height * 10)));
    return { x: start + col * width, band };
  }
  function brush(a: { x: number; band: number }, b: { x: number; band: number }) {
    const width = context?.bucket_width_ms ?? MINUTE;
    return { start: Math.min(a.x, b.x), end: Math.min(end, Math.max(a.x, b.x) + width), min: Math.min(a.band, b.band), max: Math.max(a.band, b.band) };
  }
  const shown = selection ? detail : context;
  const totals = (shown?.cells ?? []).reduce((a, c) => ({
    arrivals: a.arrivals + c.arrivals, inclusions: a.inclusions + c.inclusions,
    arrivalGas: a.arrivalGas + c.arrival_gas, inclusionGas: a.inclusionGas + c.inclusion_gas,
    known: a.known + c.arrival_gas_known + c.inclusion_gas_known,
  }), { arrivals: 0, inclusions: 0, arrivalGas: 0, inclusionGas: 0, known: 0 });
  const duration = ((selection?.end ?? end) - (selection?.start ?? start)) / MINUTE || 1;
  const distribution = Array.from({ length: 10 }, (_, band) => (shown?.cells ?? []).filter((c) => c.fee_band === band).reduce((n, c) => n + c.arrivals, 0));
  const step = context?.bucket_width_ms ?? MINUTE;
  const boundaries = Array.from({ length: Math.ceil((end - start) / step) }, (_, i) => start + i * step);
  const reset = () => { setSelection(null); setPlaying(false); };

  return <WorkspacePage title="Mempool Observatory"><section className="reference-card pressure-card">
    <div className="pressure-heading"><div><span className="mini-label">OBSERVED ARCHIVE · UTC</span><h2>Pressure landscape</h2><p>Explore recorded arrivals and inclusions across priority fee cap bands.</p></div>
      <label>Date <select aria-label="Observation date" value={date} onChange={(e) => { setDate(e.target.value); setOffset(0); reset(); }}>{dates.map((d) => <option key={d}>{d}</option>)}</select></label></div>
    {error && <p role="alert">{error}</p>}
    {!date && !error && <p>{dates.length ? "Loading…" : "No indexed observation dates available."}</p>}
    {date && <>
      <div className="pressure-controls">
        <label>Window <select value={hours} onChange={(e) => { const h = Number(e.target.value); setHours(h); setOffset(0); reset(); }}>{[1, 6, 12, 24].map((h) => <option key={h} value={h}>{h} hours</option>)}</select></label>
        <label>Start hour <select value={offset} onChange={(e) => { setOffset(Number(e.target.value)); reset(); }}>{Array.from({ length: 25 - hours }, (_, n) => <option key={n} value={n}>{String(n).padStart(2, "0")}:00</option>)}</select></label>
        <label>Event <select value={event} onChange={(e) => setEvent(e.target.value as typeof event)}><option value="arrival">Arrivals</option><option value="inclusion">Inclusions</option></select></label>
        <label>Weight <select value={metric} onChange={(e) => setMetric(e.target.value as typeof metric)}><option value="count">Records</option><option value="gas">Gas limit</option></select></label>
        <label>Transaction type <select value={type} onChange={(e) => { setType(e.target.value); reset(); }}><option value="">All types</option>{["0", "1", "2", "3", "4", "unknown"].map((t) => <option key={t} value={t}>{t}</option>)}</select></label>
        <label>Source <select value={source} onChange={(e) => { setSource(e.target.value); reset(); }}><option value="">All source values</option>{context?.sources.map((s) => <option key={s.source} value={s.source}>{s.source}</option>)}{source && !context?.sources.some((s) => s.source === source) && <option value={source}>{source}</option>}</select></label>
        <button onClick={() => { setPlaying(!playing); setSelection(null); }} disabled={hours === 24 || offset + hours >= 24 && !playing}>{playing ? "Pause" : "Play windows"}</button>
      </div>
      <p className="pressure-caption">{date} · {time(start)}–{time(end)} UTC{loading ? " · Loading…" : ""} · Priority fee cap in gwei, logarithmic bands</p>
      <div className="pressure-plot"><div className="pressure-axis">{[...bands].reverse().map((b) => <span key={b}>{b}</span>)}</div>
        <canvas ref={canvas} role="img" aria-label="Pressure landscape: time horizontally, logarithmic priority fee cap bands vertically. Use the selection controls below or drag to select." className="pressure-canvas"
          onPointerDown={(e) => { if (!context) return; drag.current = point(e); e.currentTarget.setPointerCapture(e.pointerId); setPlaying(false); }}
          onPointerMove={(e) => { if (drag.current) setPreview(brush(drag.current, point(e))); }}
          onPointerUp={(e) => { if (drag.current) { setSelection(brush(drag.current, point(e))); setPreview(null); drag.current = null; } }}
          onPointerCancel={() => { drag.current = null; setPreview(null); }} /></div>
      <div className="pressure-ticks">{[0, 1, 2, 3, 4].map((n) => <span key={n}>{time(start + (end - start) * n / 4)}</span>)}</div>
      <p className="pressure-caption">Brighter cells indicate more {metric === "count" ? "records" : "recorded gas limit"}. Blank cells have no recorded values; coverage may be incomplete. Drag across the plot to select time and fee bands.</p>
      <div className="pressure-controls"><label>Fee band <select value={selection && selection.min === selection.max ? selection.min : ""} onChange={(e) => { setPlaying(false); setSelection({ start: selection?.start ?? start, end: selection?.end ?? end, min: e.target.value === "" ? 0 : Number(e.target.value), max: e.target.value === "" ? 9 : Number(e.target.value) }); }}>
        <option value="">All bands</option>{bands.map((b, i) => <option key={b} value={i}>{b} gwei</option>)}</select></label>
        <label>Selection start <select value={selection?.start ?? start} onChange={(e) => { const at = Number(e.target.value); setPlaying(false); setSelection({ start: at, end: Math.max(at + step, selection?.end ?? end), min: selection?.min ?? 0, max: selection?.max ?? 9 }); }}>{boundaries.map((at) => <option key={at} value={at}>{time(at)}</option>)}</select></label>
        <label>Selection end <select value={selection?.end ?? end} onChange={(e) => { setPlaying(false); setSelection({ start: selection?.start ?? start, end: Number(e.target.value), min: selection?.min ?? 0, max: selection?.max ?? 9 }); }}>{[...boundaries.filter((at) => at > (selection?.start ?? start)), end].map((at) => <option key={at} value={at}>{time(at)}</option>)}</select></label>
        <button onClick={reset}>Clear selection</button><span>{selection ? `Selected ${time(selection.start)}–${time(selection.end)} UTC · ${bands[selection.min]} to ${bands[selection.max]} gwei` : "Entire window selected"}</span></div>
      <div className="pressure-stats"><div><span>ARRIVAL RECORDS / MIN</span><strong>{number(totals.arrivals / duration)}</strong></div><div><span>INCLUSION RECORDS / MIN</span><strong>{number(totals.inclusions / duration)}</strong></div><div><span>ARRIVAL GAS LIMIT</span><strong>{number(totals.arrivalGas)}</strong></div><div><span>INCLUSION GAS LIMIT</span><strong>{number(totals.inclusionGas)}</strong></div></div>
      <div className="pressure-panels"><section><h3>Arrival fee distribution</h3><ul>{bands.map((b, i) => <li key={b}><span>{b}</span><i style={{ width: `${distribution[i] / Math.max(1, ...distribution) * 100}%` }} /><b>{number(distribution[i])}</b></li>)}</ul></section>
        <section><h3>Observation source coverage</h3><p>Source values for the selected time, fee and type filters. Unknown means the archive did not record a source.</p><ul>{(shown?.sources ?? []).filter((s) => !source || s.source === source).map((s) => <li key={s.source}><span>{s.source}</span><b>{number(s.arrivals)} arrivals · {number(s.inclusions)} inclusions</b></li>)}</ul>{shown?.sources_truncated && <p>Showing the 100 most frequent source values.</p>}</section></div>
      <p className="pressure-caption">Gas values sum recorded transaction gas limits, not gas consumed. {number(totals.known)} records have a known gas limit. Fee bands use the recorded priority fee cap; effective tips require a contemporaneous base fee. Counts are archive records and may repeat. Inclusion and arrival rates describe different event times. This view does not establish global mempool state or unresolved backlog.</p>
    </>}
  </section></WorkspacePage>;
}
