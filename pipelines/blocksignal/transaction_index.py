"""Build the transaction explorer's observed history in a published DuckDB store."""
from pathlib import Path

import duckdb
import pyarrow.parquet as pq


def build_transaction_index(connection: duckdb.DuckDBPyConnection, paths: list[Path]) -> None:
    columns = set().union(*(set(pq.read_schema(path).names) for path in paths))

    def value(name: str, kind: str = "VARCHAR") -> str:
        return f"TRY_CAST({name} AS {kind})" if name in columns else f"NULL::{kind}"

    def decimal(name: str) -> str:
        raw = f"trim({value(name)})"
        return f"CASE WHEN regexp_full_match({raw}, '[0-9]+') THEN coalesce(nullif(ltrim({raw}, '0'), ''), '0') END"

    files = ", ".join("'" + str(path.resolve()).replace("'", "''") + "'" for path in paths)
    tx_type = f"lower(trim({value('tx_type')}))"
    connection.execute(f"""
        CREATE TABLE transaction_observations AS
        SELECT DISTINCT coalesce(nullif(trim({value('chain_id')}), ''), 'unknown') AS chain_id,
            lower(trim({value('tx_hash')})) AS tx_hash,
            {value('observed_at_ms', 'BIGINT')} AS observed_at_ms,
            coalesce({value('source_timestamp_ms', 'BIGINT')}, {value('observed_at_ms', 'BIGINT')}) AS original_observed_at_ms,
            lower(nullif(trim({value('sender')}), '')) AS sender,
            lower(nullif(trim({value('recipient')}), '')) AS recipient,
            {decimal('nonce')} AS nonce,
            CASE {tx_type} WHEN '0x0' THEN '0' WHEN '0x1' THEN '1' WHEN '0x2' THEN '2'
                WHEN '0x3' THEN '3' WHEN '0x4' THEN '4'
                ELSE CASE WHEN {tx_type} IN ('0', '1', '2', '3', '4') THEN {tx_type} END END AS tx_type,
            {decimal('gas_price_wei')} AS gas_price_wei,
            {decimal('max_fee_wei')} AS max_fee_wei,
            {decimal('priority_fee_wei')} AS priority_fee_wei,
            {decimal('gas_limit')} AS gas_limit,
            {decimal('value_wei')} AS value_wei,
            nullif(trim({value('sources')}), '') AS source,
            CASE WHEN {value('block_number', 'BIGINT')} > 0 THEN {value('block_number', 'BIGINT')} END AS block_number,
            {value('block_timestamp_ms', 'BIGINT')} AS block_timestamp_ms,
            {value('inclusion_delay_ms', 'BIGINT')} AS original_delay_ms,
            {decimal('known_base_fee_wei')} AS known_base_fee_wei,
            {value('base_fee_available_at_ms', 'BIGINT')} AS base_fee_available_at_ms
        FROM read_parquet([{files}], union_by_name = true)
        WHERE regexp_full_match(lower(trim({value('tx_hash')})), '0x[0-9a-f]{{64}}')
            AND {value('observed_at_ms', 'BIGINT')} >= 0
    """)
    connection.execute("""
        CREATE TABLE transactions AS
        WITH firsts AS (
            SELECT * FROM transaction_observations
            QUALIFY row_number() OVER (PARTITION BY chain_id, tx_hash
                ORDER BY observed_at_ms, source NULLS LAST, sender NULLS LAST, nonce NULLS LAST) = 1
        ), stats AS (
            SELECT chain_id, tx_hash, count(*) AS observation_count,
                count(DISTINCT source) AS source_count, count(DISTINCT block_number) AS block_count,
                min(block_number) AS reported_block,
                min_by(block_timestamp_ms, observed_at_ms) FILTER (WHERE block_number IS NOT NULL) AS reported_block_time,
                min_by(original_delay_ms, observed_at_ms) FILTER (WHERE block_number IS NOT NULL) AS reported_delay
            FROM transaction_observations GROUP BY chain_id, tx_hash
        )
        SELECT f.chain_id, f.tx_hash, f.observed_at_ms, f.original_observed_at_ms,
            f.sender, f.recipient, f.nonce, f.tx_type, f.gas_price_wei, f.max_fee_wei,
            f.priority_fee_wei, f.gas_limit, f.value_wei, f.known_base_fee_wei, f.base_fee_available_at_ms,
            CASE WHEN f.tx_type IN ('0', '1') THEN f.gas_price_wei
                 WHEN f.tx_type IN ('2', '3', '4') THEN f.max_fee_wei END AS fee_cap_wei,
            s.observation_count, s.source_count, s.block_count > 1 AS block_conflict,
            CASE WHEN s.block_count = 1 THEN s.reported_block END AS block_number,
            CASE WHEN s.block_count = 1 THEN s.reported_block_time END AS block_timestamp_ms,
            CASE WHEN s.block_count = 1 THEN s.reported_delay END AS original_delay_ms,
            CASE WHEN s.block_count = 1 AND s.reported_delay IS NOT NULL
                 THEN greatest(0, s.reported_delay) END AS duration_lower_bound_ms,
            CASE WHEN s.block_count > 1 THEN 'conflicting_block_metadata'
                 WHEN s.block_count = 0 THEN 'unknown_outcome'
                 ELSE 'included' END AS outcome,
            CASE WHEN s.block_count != 1 OR s.reported_delay IS NULL THEN 'unknown'
                 WHEN s.reported_delay < 0 THEN 'same_slot_ambiguous'
                 ELSE 'positive_slot_timestamp_delay' END AS timing_quality,
            CASE WHEN s.block_count > 1 THEN 'conflicting'
                 WHEN s.block_count = 0 THEN 'outcome_unknown'
                 WHEN s.reported_delay < 0 THEN 'timing_ambiguous'
                 WHEN s.reported_delay IS NULL THEN 'timing_unknown'
                 ELSE 'reported_inclusion' END AS label_quality
        FROM firsts f JOIN stats s USING (chain_id, tx_hash)
    """)
    connection.execute("CREATE INDEX idx_transactions_hash ON transactions(tx_hash)")
    connection.execute("CREATE INDEX idx_transactions_seen ON transactions(observed_at_ms)")
    connection.execute("CREATE INDEX idx_transactions_family ON transactions(chain_id, sender, nonce)")
    connection.execute("CREATE INDEX idx_observations_hash ON transaction_observations(tx_hash)")
    connection.execute("CREATE INDEX idx_observations_seen ON transaction_observations(observed_at_ms)")
