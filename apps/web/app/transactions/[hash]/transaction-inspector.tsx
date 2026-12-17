"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import {
  explorerFetch, readable, timeLabel, transactionUrl, type TransactionDetail,
} from "../../../lib/transactions";

function Facts({ entries }: { entries: [string, string | number | null | undefined][] }) {
  return <dl className="inspector">{entries.map(([name, value]) =>
    <div key={name}><dt>{name}</dt><dd>{value ?? "Unavailable"}</dd></div>)}</dl>;
}

export function TransactionInspector({ hash, chain }: { hash: string; chain?: string }) {
  const query = useQuery({ queryKey: ["transaction", hash, chain], queryFn: ({ signal }) =>
    explorerFetch<TransactionDetail>("/api/v1/transactions/" + hash +
      (chain ? "?" + new URLSearchParams({ chain }).toString() : ""), signal) });
  const data = query.data;
  const tx = data?.transaction;
  const base = tx?.base_fee_available_at_ms != null && tx.base_fee_available_at_ms <= tx.observed_at_ms
    ? tx.known_base_fee_wei : null;
  return <div className="reference-stack">
    <Link href="/transactions">Return to transaction explorer</Link>
    <p className="hash-value">{hash}</p>
    {query.isPending && <p role="status">Loading transaction…</p>}
    {query.isError && <p role="alert">{query.error.message} <button type="button" onClick={() => query.refetch()}>Retry</button></p>}
    {data && tx && <>
      <section className="reference-card"><h2>Transaction characteristics</h2>
        <Facts entries={[["Chain", tx.chain_id], ["Type", readable(tx.tx_type)], ["Sender", tx.sender],
          ["Recipient", tx.recipient], ["Nonce", tx.nonce], ["Value (wei)", tx.value_wei], ["Gas limit", tx.gas_limit]]} />
      </section>
      <section className="reference-card"><h2>Inclusion and timing</h2>
        <Facts entries={[["First observed", timeLabel(tx.observed_at_ms)],
          ["Original source timestamp", timeLabel(tx.original_observed_at_ms)], ["Outcome", readable(tx.outcome)],
          ["Reported block", tx.block_number], ["Block timestamp", timeLabel(tx.block_timestamp_ms)],
          ["Original delay (ms)", tx.original_delay_ms], ["Adjusted delay lower bound (ms)", tx.duration_lower_bound_ms],
          ["Timing quality", readable(tx.timing_quality)], ["Label quality", readable(tx.label_quality)]]} />
        <p className="reference-note">Negative source delays are retained. The adjusted lower bound clips them to zero because the slot timestamp can precede observation. Missing block metadata leaves the outcome unknown.</p>
      </section>
      <section className="reference-card"><h2>Fee breakdown</h2>
        <Facts entries={[["Gas price (wei)", tx.gas_price_wei], ["Maximum fee (wei)", tx.max_fee_wei],
          ["Priority fee cap (wei)", tx.priority_fee_wei], ["Execution fee cap (wei)", tx.fee_cap_wei],
          ["Base fee known at observation (wei)", base]]} />
        <p className="reference-note">Fee caps are submitted limits. Actual execution fees require block and receipt data.</p>
      </section>
      <section className="reference-card"><h2>Observation timeline</h2>
        <p>{tx.observation_count} distinct recorded observations · {tx.source_count} reported source values</p>
        <div className="explorer-table"><table><thead><tr><th>Observed</th><th>Original timestamp</th><th>Source</th><th>Block</th><th>Original delay (ms)</th></tr></thead>
          <tbody>{data.observations.map((o, i) => <tr key={i}><td>{timeLabel(o.observed_at_ms)}</td>
            <td>{timeLabel(o.original_observed_at_ms)}</td><td>{o.source ?? "Unknown"}</td>
            <td>{o.block_number ?? "Unknown"}</td><td>{o.original_delay_ms ?? "Unknown"}</td></tr>)}</tbody></table></div>
        {data.observations_truncated && <p>Showing the first 1,000 observations.</p>}
      </section>
      <section className="reference-card"><h2>Same nonce family</h2>
        {!tx.sender || !tx.nonce ? <p>Sender or nonce metadata is unavailable.</p> :
          <><p>Observed hashes sharing this chain, sender and nonce. A shared nonce alone does not establish replacement.</p>
          <ul>{data.family.map(member => <li key={member.tx_hash}>
            <Link href={transactionUrl(member.tx_hash, member.chain_id)}>{member.tx_hash}</Link>
            {" · "}{timeLabel(member.observed_at_ms)} · {readable(member.outcome)}
          </li>)}</ul>{data.family_truncated && <p>Showing the first 1,000 family members.</p>}</>}
      </section>
      <section className="reference-card"><h2>Congestion at first observation</h2>
        {data.congestion ? <Facts entries={[["UTC minute", timeLabel(data.congestion.bucket_ms)],
          ["Observed records", data.congestion.observed_transactions], ["Reported inclusions", data.congestion.included_transactions]]} />
          : <p>Historical minute summary unavailable.</p>}
        <p className="reference-note">Counts describe the observed archive on this chain and may include repeated records across partitions.</p>
      </section>
      <section className="reference-card"><h2>Provenance and predictions</h2>
        <p>Published normalized observations for chain {tx.chain_id}. Source values are shown as recorded. Inclusion metadata is reported by the archive.</p>
        <p>Historical prediction comparison is unavailable without a model trained before this observation.</p>
        <Link href="/data">Inspect dataset coverage</Link>
      </section>
    </>}
  </div>;
}
