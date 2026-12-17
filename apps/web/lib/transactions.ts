import { resolveApiUrl } from "@blocksignal/config";

export type Transaction = {
  chain_id: string; tx_hash: string; observed_at_ms: number; original_observed_at_ms: number;
  sender: string | null; recipient: string | null; nonce: string | null; tx_type: string | null;
  gas_price_wei: string | null; max_fee_wei: string | null; priority_fee_wei: string | null;
  gas_limit: string | null; value_wei: string | null; known_base_fee_wei: string | null;
  base_fee_available_at_ms: number | null; fee_cap_wei: string | null;
  observation_count: number; source_count: number; block_conflict: boolean;
  block_number: number | null; block_timestamp_ms: number | null; original_delay_ms: number | null;
  duration_lower_bound_ms: number | null; outcome: string; timing_quality: string; label_quality: string;
};
export type TransactionPage = { rows: Transaction[]; total: number };
export type Observation = {
  observed_at_ms: number; original_observed_at_ms: number; source: string | null;
  block_number: number | null; block_timestamp_ms: number | null; original_delay_ms: number | null;
};
export type TransactionDetail = {
  transaction: Transaction; observations: Observation[]; observations_truncated: boolean;
  family: Transaction[]; family_truncated: boolean;
  congestion: { bucket_ms: number; observed_transactions: number; included_transactions: number } | null;
};

export const apiUrl = resolveApiUrl(process.env.NEXT_PUBLIC_API_URL);
export function transactionUrl(hash: string, chain: string) {
  return `/transactions/${encodeURIComponent(hash)}?chain=${encodeURIComponent(chain)}`;
}
export async function explorerFetch<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(apiUrl + path, { signal, cache: "no-store" });
  if (!response.ok) {
    if (response.status === 503) throw new Error("The published transaction index is unavailable.");
    if (response.status === 404) throw new Error("This hash was not found in the published observations.");
    throw new Error((await response.text()).slice(0, 300) || "Transaction query failed.");
  }
  return response.json() as Promise<T>;
}
export function timeLabel(ms: number | null) {
  if (ms == null || !Number.isFinite(ms) || Math.abs(ms) > 8.64e15) return "Unavailable";
  return new Date(ms).toISOString().replace("T", " ").replace("Z", " UTC");
}
export function readable(value: string | number | null | undefined) {
  return value == null ? "Unavailable" : String(value).replaceAll("_", " ");
}
