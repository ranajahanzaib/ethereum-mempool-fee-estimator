"use client";

import { useEffect, useState } from "react";

const api = process.env.NEXT_PUBLIC_API_URL ?? "http://127.0.0.1:8080";
type Coverage = {
  status?: string;
  date?: string;
  rows?: number;
  available_days?: number;
  requested_days?: number;
  missing_days?: number;
  included_rows?: number;
  same_slot_ambiguous_rows?: number;
  model_status?: string;
  limitation?: string;
};
type TimingDay = {
  date: string;
  rows: number;
  unknown_delay_rows: number;
  timing_ambiguous_rows: number;
  zero_delay_rows: number;
  positive_delay_rows: number;
  nonnegative_p50_ms: number | null;
  nonnegative_p90_ms: number | null;
};
type TimingAnalytics = {
  status?: string;
  time_basis?: string;
  selection?: string;
  quantile_rule?: string;
  limitation?: string;
  totals?: {
    days: number;
    rows: number;
    timing_ambiguous_rows: number;
    zero_delay_rows: number;
    positive_delay_rows: number;
  };
  daily?: TimingDay[];
};

function timingPath(
  days: TimingDay[],
  key: "nonnegative_p50_ms" | "nonnegative_p90_ms",
  max: number,
) {
  const points: string[] = [];
  let started = false;
  days.forEach((day, index) => {
    const value = day[key];
    if (value == null || !Number.isFinite(value)) return;
    const x = 42 + (index / Math.max(days.length - 1, 1)) * 682;
    const y = 188 - (Math.log1p(value / 1000) / Math.log1p(max / 1000)) * 160;
    points.push(`${started ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`);
    started = true;
  });
  return points.join(" ");
}

function timingAxisSeconds(maxMs: number, tick: number) {
  return Math.round(Math.expm1((Math.log1p(maxMs / 1000) * tick) / 3));
}

function formatGwei(wei: string) {
  const value = BigInt(wei);
  const fraction = (value % 1_000_000_000n)
    .toString()
    .padStart(9, "0")
    .replace(/0+$/, "");
  return `${value / 1_000_000_000n}${fraction ? `.${fraction}` : ""}`;
}

export default function Home() {
  const [mode, setMode] = useState<"dynamic" | "legacy">("dynamic");
  const [base, setBase] = useState("");
  const [feeCap, setFeeCap] = useState("");
  const [tip, setTip] = useState("");
  const [gasPrice, setGasPrice] = useState("");
  const [result, setResult] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [health, setHealth] = useState("Checking API");
  const [coverage, setCoverage] = useState<Coverage | null>(null);
  const [timing, setTiming] = useState<TimingAnalytics | null>(null);
  const timingMax = Math.max(
    ...(timing?.daily?.map((day) => day.nonnegative_p90_ms ?? 0) ?? [0]),
    1,
  );

  useEffect(() => {
    fetch("/api/coverage", { cache: "no-store" })
      .then((r) => r.json())
      .then((data: Coverage) => setCoverage(data))
      .catch(() => setCoverage(null));
    fetch("/api/analytics", { cache: "no-store" })
      .then((r) => r.json())
      .then((data: TimingAnalytics) => setTiming(data))
      .catch(() => setTiming(null));
    void checkHealth();
  }, []);

  async function checkHealth() {
    try {
      const response = await fetch(`${api}/health`, { cache: "no-store" });
      const data = await response.json();
      setHealth(
        response.ok
          ? `API ${data.status} · model ${data.model_status}`
          : "API unavailable",
      );
    } catch {
      setHealth("API offline");
    }
  }

  async function calculate() {
    setBusy(true);
    setResult("");
    try {
      const response = await fetch(`${api}/v1/fees/calculate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          mode === "legacy"
            ? { tx_type: mode, base_fee_wei: base, gas_price_wei: gasPrice }
            : {
                tx_type: mode,
                base_fee_wei: base,
                max_fee_wei: feeCap,
                max_priority_fee_wei: tip,
              },
        ),
      });
      const raw = await response.text();
      let data: {
        error?: string;
        eligible?: boolean;
        effective_priority_fee_wei?: string | null;
      } | null = null;
      try {
        data = raw ? JSON.parse(raw) : null;
      } catch {
        data = null;
      }
      if (!response.ok) {
        throw new Error(data?.error ?? (raw.trim() || "Fee request failed"));
      }
      if (!data) {
        throw new Error("Invalid fee response");
      }
      const priority =
        data.effective_priority_fee_wei == null
          ? "Not eligible at this base fee"
          : `${formatGwei(data.effective_priority_fee_wei)} gwei effective priority fee`;
      setResult(
        `${data.eligible ? "Fee eligible" : "Below base fee cap"} · ${priority}`,
      );
    } catch (error) {
      setResult(error instanceof Error ? error.message : "API unavailable");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="shell">
      <aside className="rail">
        <a className="brand" href="#overview">
          <span className="brand-mark">B</span>
          <span>
            BLOCK<span className="muted">SIGNAL</span>
            <small>ETHEREUM INTELLIGENCE</small>
          </span>
        </a>
        <div className="rail-label">WORKSPACE</div>
        <nav>
          {[
            ["◈", "Overview", "overview"],
            ["⌁", "Inclusion predictor", "predictor"],
            ["⇄", "Fee simulator", "fees"],
            ["▥", "Mempool observatory", "observatory"],
            ["◷", "Historical replay", "replay"],
            ["⌕", "Transaction explorer", "transactions"],
            ["⌘", "Model laboratory", "models"],
          ].map(([icon, label, id], i) => (
            <a key={id} className={i === 0 ? "active" : ""} href={`#${id}`}>
              <span>{icon}</span>
              {label}
            </a>
          ))}
        </nav>
        <div className="rail-bottom">
          <div className="pulse" />
          <div>
            <b>Historical mode</b>
            <small>Live RPC not configured</small>
          </div>
        </div>
      </aside>
      <section className="content" id="overview">
        <header className="topbar">
          <div className="crumb">
            NETWORK INTELLIGENCE <span>/</span> OVERVIEW
          </div>
          <div className="top-actions">
            <span className="chain">
              <i /> ETHEREUM MAINNET
            </span>
            <button
              className="icon-button"
              aria-label="Refresh API status"
              onClick={checkHealth}
            >
              ↻
            </button>
          </div>
        </header>
        <div className="page-wrap">
          <div className="eyebrow">
            <span className="eyebrow-line" /> TRANSACTION INTELLIGENCE · MAINNET
          </div>
          <div className="headline">
            <div>
              <h1>
                Understand the queue.
                <br />
                <em>Predict inclusion.</em>
              </h1>
              <p>
                Probabilistic transaction intelligence, grounded in observed
                Ethereum mempool data.
              </p>
            </div>
            <div className="health">
              <span className="health-dot" />
              {health}
              <button onClick={checkHealth}>CHECK</button>
            </div>
          </div>

          <div className="status-banner">
            <span className="status-icon">!</span>
            <div>
              <b>
                {coverage?.rows
                  ? `${coverage.rows.toLocaleString()} observed transactions loaded · ${coverage.date}`
                  : "Research data not yet connected"}
              </b>
              <p>
                {coverage?.limitation ??
                  "Predictions stay unavailable until an outcome-ascertained dataset is processed and a validated model is registered. No illustrative probabilities are shown."}
              </p>
            </div>
            <a href="#coverage">DATA COVERAGE ↗</a>
          </div>

          <div className="section-heading" id="predictor">
            <div>
              <span className="section-index">01</span>
              <h2>Inclusion predictor</h2>
            </div>
            <span className="section-note">
              OBSERVER-RELATIVE · MODEL REQUIRED
            </span>
          </div>
          <section className="predict-card" id="fees">
            <div className="predict-intro">
              <div className="mini-label">TRANSACTION PROFILE</div>
              <h3>
                Model the wait.
                <br />
                <em>When the data is ready.</em>
              </h3>
              <p>
                Submit a hypothetical fee profile to evaluate inclusion timing.
                The prediction service reports unavailable until a model with
                adequate censoring follow-up is registered.
              </p>
              <div className="horizons">
                <span>12 SEC</span>
                <span>30 SEC</span>
                <span>60 SEC</span>
                <span>120 SEC</span>
              </div>
            </div>
            <div className="form-panel">
              <div className="form-head">
                <div>
                  <b>Fee parameters</b>
                  <small>Exact wei inputs · no floating point</small>
                </div>
                <div className="segmented">
                  <button
                    className={mode === "dynamic" ? "selected" : ""}
                    onClick={() => setMode("dynamic")}
                  >
                    EIP-1559
                  </button>
                  <button
                    className={mode === "legacy" ? "selected" : ""}
                    onClick={() => setMode("legacy")}
                  >
                    Legacy
                  </button>
                </div>
              </div>
              <label>
                Base fee scenario <span>WEI</span>
                <input
                  value={base}
                  onChange={(e) => setBase(e.target.value)}
                  inputMode="numeric"
                  placeholder="Enter base fee in wei"
                />
              </label>
              {mode === "dynamic" ? (
                <div className="field-row">
                  <label>
                    Max fee <span>WEI</span>
                    <input
                      value={feeCap}
                      onChange={(e) => setFeeCap(e.target.value)}
                      inputMode="numeric"
                      placeholder="Fee cap in wei"
                    />
                  </label>
                  <label>
                    Priority fee <span>WEI</span>
                    <input
                      value={tip}
                      onChange={(e) => setTip(e.target.value)}
                      inputMode="numeric"
                      placeholder="Tip cap in wei"
                    />
                  </label>
                </div>
              ) : (
                <label>
                  Gas price <span>WEI</span>
                  <input
                    value={gasPrice}
                    onChange={(e) => setGasPrice(e.target.value)}
                    inputMode="numeric"
                    placeholder="Gas price in wei"
                  />
                </label>
              )}
              <button
                className="primary-button"
                onClick={calculate}
                disabled={busy}
              >
                {busy ? "CALCULATING…" : "CHECK FEE ELIGIBILITY"}
                <span>↗</span>
              </button>
              {result && (
                <div className="result-line" role="status">
                  {result}
                </div>
              )}
              <div className="predict-unavailable">
                Inclusion probability unavailable{" "}
                <span>NO VALIDATED MODEL</span>
              </div>
            </div>
          </section>

          <div className="section-heading lower" id="observatory">
            <div>
              <span className="section-index">02</span>
              <h2>Observed inclusion timing</h2>
            </div>
            <span className="section-note">
              HISTORICAL · INCLUDED TRANSACTIONS ONLY
            </span>
          </div>
          <div className="observatory-grid">
            <article className="data-panel timing-panel">
              <div className="panel-head">
                <div>
                  <span className="mini-label">
                    DESCRIPTIVE DELAY DISTRIBUTION
                  </span>
                  <h3>Daily observed inclusion delay</h3>
                </div>
                <span className="unavailable-tag">
                  {timing?.daily?.length
                    ? `${timing.daily.length} DAYS`
                    : "AGGREGATES NOT BUILT"}
                </span>
              </div>
              {timing?.daily?.length ? (
                <>
                  <div className="timing-chart-wrap">
                    <svg
                      className="timing-chart"
                      viewBox="0 0 760 220"
                      role="img"
                      aria-label="Daily median and ninetieth percentile of nonnegative observed inclusion delay; logarithmic vertical scale"
                    >
                      {[0, 1, 2, 3].map((tick) => (
                        <g key={tick}>
                          <line
                            x1="42"
                            x2="724"
                            y1={188 - tick * 53.3}
                            y2={188 - tick * 53.3}
                            className="chart-grid-line"
                          />
                          <text
                            x="4"
                            y={191 - tick * 53.3}
                            className="chart-axis-label"
                          >
                            {timingAxisSeconds(timingMax, tick)}s
                          </text>
                        </g>
                      ))}
                      <path
                        d={timingPath(
                          timing.daily,
                          "nonnegative_p90_ms",
                          timingMax,
                        )}
                        className="timing-p90"
                      />
                      <path
                        d={timingPath(
                          timing.daily,
                          "nonnegative_p50_ms",
                          timingMax,
                        )}
                        className="timing-p50"
                      />
                      <text x="42" y="210" className="chart-axis-label">
                        {timing.daily[0]?.date}
                      </text>
                      <text
                        x="724"
                        y="210"
                        textAnchor="end"
                        className="chart-axis-label"
                      >
                        {timing.daily[timing.daily.length - 1]?.date}
                      </text>
                    </svg>
                    <div className="timing-legend">
                      <span>
                        <i className="legend-p50" />
                        Median
                      </span>
                      <span>
                        <i className="legend-p90" />
                        90th percentile
                      </span>
                      <span>Vertical axis: log seconds</span>
                    </div>
                  </div>
                  <div className="timing-caveat">
                    {timing.time_basis}. Negative slot-timestamp delays (
                    {timing.totals?.timing_ambiguous_rows.toLocaleString()}) are
                    counted as timing-ambiguous and excluded from quantiles.
                    Included transactions only; this is not a
                    pending-transaction queue or an inclusion probability.
                  </div>
                </>
              ) : (
                <div className="empty-plot">
                  <div className="plot-lines" />
                  <div className="empty-center">
                    <span>⌁</span>
                    <b>Timing aggregates unavailable</b>
                    <small>
                      Run the pipeline aggregate-timing command after
                      normalization.
                    </small>
                  </div>
                </div>
              )}
              <div className="panel-foot">
                <span>
                  Daily nonnegative slot timestamp delay · n=
                  {timing?.totals
                    ? (
                        timing.totals.positive_delay_rows +
                        timing.totals.zero_delay_rows
                      ).toLocaleString()
                    : "—"}
                </span>
                <a className="timing-export" href="/api/analytics?format=csv">
                  EXPORT CSV ↗
                </a>
              </div>
            </article>
            <article className="data-panel coverage-panel" id="coverage">
              <div className="panel-head">
                <div>
                  <span className="mini-label">DATA PROVENANCE</span>
                  <h3>Coverage ledger</h3>
                </div>
                <span className="unavailable-tag">
                  {coverage?.rows ? "OBSERVATIONS LOADED" : "NOT INGESTED"}
                </span>
              </div>
              <div className="coverage-empty">
                <div className="ledger-row">
                  <span>Flashbots archive</span>
                  <b>{coverage?.date ?? "—"}</b>
                </div>
                <div className="ledger-row">
                  <span>Normalized days</span>
                  <b>
                    {coverage?.available_days?.toLocaleString() ?? "—"} /{" "}
                    {coverage?.requested_days?.toLocaleString() ?? "—"}
                  </b>
                </div>
                <div className="ledger-row">
                  <span>Observed transactions</span>
                  <b>{coverage?.rows?.toLocaleString() ?? "—"}</b>
                </div>
                <div className="ledger-row">
                  <span>Missing archive days</span>
                  <b>{coverage?.missing_days?.toLocaleString() ?? "—"}</b>
                </div>
                <div className="ledger-row">
                  <span>Same-slot ambiguous timing</span>
                  <b>
                    {coverage?.same_slot_ambiguous_rows?.toLocaleString() ??
                      "—"}
                  </b>
                </div>
                <div className="ledger-row">
                  <span>Active model</span>
                  <b>None registered</b>
                </div>
              </div>
              <a
                className="text-link"
                href="https://github.com/flashbots/mempool-dumpster"
                target="_blank"
                rel="noreferrer"
              >
                SOURCE DATASET ↗
              </a>
            </article>
          </div>

          <div className="section-heading lower">
            <div>
              <span className="section-index">03</span>
              <h2>Fee response</h2>
            </div>
            <span className="section-note">EIP-1559 · PROTOCOL RULES</span>
          </div>
          <div className="bottom-grid">
            <article className="note-card">
              <span className="mini-label">FEE MECHANICS</span>
              <h3>Eligibility follows the base fee.</h3>
              <p>
                Dynamic-fee transactions are eligible when max fee is at least
                the block base fee. Effective priority fee is bounded by both
                the tip cap and remaining fee cap.
              </p>
              <div className="formula">
                min(priority fee cap, max fee − base fee)
              </div>
            </article>
            <article className="note-card" id="replay">
              <span className="mini-label">HISTORICAL REPLAY</span>
              <h3>Replay requires coverage.</h3>
              <p>
                Replay will expose observed source coverage, timestamp
                ambiguity, and censoring cutoffs alongside each historical
                snapshot.
              </p>
              <span className="unavailable-tag">WAITING FOR DATA</span>
            </article>
          </div>
          <div className="bottom-grid lower">
            <article className="note-card" id="transactions">
              <span className="mini-label">TRANSACTION EXPLORER</span>
              <h3>Hash lookup unavailable.</h3>
              <p>
                Canonical transaction lookup requires an execution layer
                transaction index, which is not configured for this data slice.
              </p>
              <span className="unavailable-tag">NO EXECUTION DATA INDEX</span>
            </article>
            <article className="note-card" id="models">
              <span className="mini-label">MODEL LABORATORY</span>
              <h3>No validated candidate.</h3>
              <p>
                The six-month archive has no non-included or independently
                right-censored comparison cohort. Calibration and generalization
                cannot be evaluated from these observations.
              </p>
              <span className="unavailable-tag">NO MODEL REGISTERED</span>
            </article>
          </div>
          <footer>
            <span>
              BLOCKSIGNAL <i>·</i> Understand the queue. Predict inclusion.
            </span>
            <span>OBSERVED DATA ONLY · PREDICTIONS REQUIRE VALIDATION</span>
          </footer>
        </div>
      </section>
    </main>
  );
}
