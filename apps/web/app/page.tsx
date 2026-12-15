"use client";

import { createApiClient, requestJson } from "@blocksignal/api-client";
import { resolveApiUrl } from "@blocksignal/config";
import { coverageSchema, timingSchema } from "@blocksignal/contracts";
import { Button, DetailsDialog } from "@blocksignal/ui";
import { timingAxisSeconds, timingPath } from "@blocksignal/visualization";
import { useQuery } from "@tanstack/react-query";
import { useWorkspaceWindow } from "./workspace-shell";
import { FeeWorkspace } from "./fee-workspace";
import { filterWindow } from "../lib/workspace-navigation";
import { usePreferences } from "./preferences-provider";
import { TimingTable } from "./timing-table";

const api = createApiClient(resolveApiUrl(process.env.NEXT_PUBLIC_API_URL));

export default function Home() {
  const { preferences } = usePreferences();
  const { window } = useWorkspaceWindow();
  const coverageQuery = useQuery({
    queryKey: ["coverage"],
    queryFn: () => requestJson("/api/coverage", coverageSchema),
  });
  const timingQuery = useQuery({
    queryKey: ["timing"],
    queryFn: () => requestJson("/api/analytics", timingSchema),
  });
  const healthQuery = useQuery({ queryKey: ["health"], queryFn: api.health });
  const coverage = coverageQuery.data;
  const rawTiming = timingQuery.data;
  const daily = filterWindow(rawTiming?.daily ?? [], window);
  const timing = rawTiming ? {
    ...rawTiming, daily,
    totals: window === "all" ? rawTiming.totals : {
      days: daily.length,
      rows: daily.reduce((n, d) => n + d.rows, 0),
      timing_ambiguous_rows: daily.reduce((n, d) => n + d.timing_ambiguous_rows, 0),
      zero_delay_rows: daily.reduce((n, d) => n + d.zero_delay_rows, 0),
      positive_delay_rows: daily.reduce((n, d) => n + d.positive_delay_rows, 0),
    },
  } : undefined;
  const health = healthQuery.data
    ? `API ${healthQuery.data.status} · model ${healthQuery.data.model_status}`
    : healthQuery.isPending ? "Checking API" : "API offline";
  const timingMax = Math.max(
    ...(timing?.daily?.map((day) => day.nonnegative_p90_ms ?? 0) ?? [0]),
    1,
  );

  function checkHealth() {
    void healthQuery.refetch();
  }


  return (
    <div className="page-wrap" id="overview">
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

          <FeeWorkspace />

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
                    ? `${timing.daily.length} ${timing.daily.length === 1 ? "DAY" : "DAYS"}`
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
                {timing?.daily?.length ? (
                  <DetailsDialog
                    reducedMotion={preferences.reducedMotion}
                    title="Daily timing data"
                    description="Observed nonnegative inclusion delays by UTC date."
                    trigger={<Button variant="outline" size="sm">VIEW DATA</Button>}
                  >
                    <TimingTable rows={timing.daily} />
                  </DetailsDialog>
                ) : null}
                <a className="timing-export" href={`/api/analytics?format=csv&delimiter=${encodeURIComponent(preferences.csvDelimiter)}&header=${preferences.csvHeader ? "1" : "0"}${window === "all" ? "" : "&window=" + window}`}>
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
  );
}
