//! Bounded transaction explorer queries over the published observation index.
use super::{AnalyticsError, AnalyticsStore, HistoricalPage, historical::json_rows};
use duckdb::{Row, params};
use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
pub struct Transaction {
    pub chain_id: String,
    pub tx_hash: String,
    pub observed_at_ms: i64,
    pub original_observed_at_ms: i64,
    pub sender: Option<String>,
    pub recipient: Option<String>,
    pub nonce: Option<String>,
    pub tx_type: Option<String>,
    pub gas_price_wei: Option<String>,
    pub max_fee_wei: Option<String>,
    pub priority_fee_wei: Option<String>,
    pub gas_limit: Option<String>,
    pub value_wei: Option<String>,
    pub known_base_fee_wei: Option<String>,
    pub base_fee_available_at_ms: Option<i64>,
    pub fee_cap_wei: Option<String>,
    pub observation_count: i64,
    pub source_count: i64,
    pub block_conflict: bool,
    pub block_number: Option<i64>,
    pub block_timestamp_ms: Option<i64>,
    pub original_delay_ms: Option<i64>,
    pub duration_lower_bound_ms: Option<i64>,
    pub outcome: String,
    pub timing_quality: String,
    pub label_quality: String,
}

const COLUMNS: &str = "chain_id, tx_hash, observed_at_ms, original_observed_at_ms, sender, recipient, nonce, tx_type, \
 gas_price_wei, max_fee_wei, priority_fee_wei, gas_limit, value_wei, known_base_fee_wei, base_fee_available_at_ms, \
 fee_cap_wei, observation_count, source_count, block_conflict, block_number, block_timestamp_ms, original_delay_ms, \
 duration_lower_bound_ms, outcome, timing_quality, label_quality";

fn transaction(row: &Row<'_>) -> duckdb::Result<Transaction> {
    Ok(Transaction {
        chain_id: row.get(0)?,
        tx_hash: row.get(1)?,
        observed_at_ms: row.get(2)?,
        original_observed_at_ms: row.get(3)?,
        sender: row.get(4)?,
        recipient: row.get(5)?,
        nonce: row.get(6)?,
        tx_type: row.get(7)?,
        gas_price_wei: row.get(8)?,
        max_fee_wei: row.get(9)?,
        priority_fee_wei: row.get(10)?,
        gas_limit: row.get(11)?,
        value_wei: row.get(12)?,
        known_base_fee_wei: row.get(13)?,
        base_fee_available_at_ms: row.get(14)?,
        fee_cap_wei: row.get(15)?,
        observation_count: row.get(16)?,
        source_count: row.get(17)?,
        block_conflict: row.get(18)?,
        block_number: row.get(19)?,
        block_timestamp_ms: row.get(20)?,
        original_delay_ms: row.get(21)?,
        duration_lower_bound_ms: row.get(22)?,
        outcome: row.get(23)?,
        timing_quality: row.get(24)?,
        label_quality: row.get(25)?,
    })
}

#[derive(Debug, Default)]
pub struct TransactionFilter<'a> {
    pub start_ms: Option<i64>,
    pub end_ms: Option<i64>,
    pub min_fee: Option<&'a str>,
    pub max_fee: Option<&'a str>,
    pub tx_type: Option<&'a str>,
    pub outcome: Option<&'a str>,
    pub min_duration_ms: Option<i64>,
    pub max_duration_ms: Option<i64>,
    pub hash: Option<&'a str>,
    pub sort: &'a str,
    pub descending: bool,
    pub offset: usize,
    pub limit: usize,
}

#[derive(Debug, Serialize)]
pub struct TransactionPage {
    pub rows: Vec<Transaction>,
    pub total: i64,
}

#[derive(Debug, Serialize)]
pub struct Observation {
    pub observed_at_ms: i64,
    pub original_observed_at_ms: i64,
    pub source: Option<String>,
    pub block_number: Option<i64>,
    pub block_timestamp_ms: Option<i64>,
    pub original_delay_ms: Option<i64>,
}

#[derive(Debug, Serialize)]
pub struct Congestion {
    pub bucket_ms: i64,
    pub observed_transactions: i64,
    pub included_transactions: i64,
}

#[derive(Debug, Serialize)]
pub struct TransactionDetail {
    pub transaction: Transaction,
    pub observations: Vec<Observation>,
    pub observations_truncated: bool,
    pub family: Vec<Transaction>,
    pub family_truncated: bool,
    pub congestion: Option<Congestion>,
}

#[derive(Debug, Serialize)]
pub struct TransactionHistory {
    pub transaction: Transaction,
    pub page: HistoricalPage,
}

fn valid_hash(hash: &str) -> bool {
    hash.len() == 66 && hash.starts_with("0x") && hash[2..].bytes().all(|c| c.is_ascii_hexdigit())
}

fn valid_decimal(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 78
        && value.bytes().all(|c| c.is_ascii_digit())
        && (value == "0" || !value.starts_with('0'))
}

fn find_transaction(
    conn: &duckdb::Connection,
    hash: &str,
    chain: Option<&str>,
) -> Result<Option<Transaction>, AnalyticsError> {
    if !valid_hash(hash) || chain.is_some_and(|v| v.len() > 128) {
        return Err(AnalyticsError::InvalidQuery(
            "invalid transaction hash or chain",
        ));
    }
    let mut stmt = conn.prepare(&format!(
        "SELECT {COLUMNS} FROM transactions WHERE tx_hash = lower(?1)
        AND (CAST(?2 AS VARCHAR) IS NULL OR chain_id = ?2) ORDER BY chain_id LIMIT 2"
    ))?;
    let mut rows = stmt
        .query_map(params![hash, chain], transaction)?
        .collect::<duckdb::Result<Vec<_>>>()?;
    if rows.len() > 1 {
        return Err(AnalyticsError::InvalidQuery(
            "select a chain for this transaction hash",
        ));
    }
    Ok(rows.pop())
}

impl AnalyticsStore {
    /// Return a page of recorded observations or same nonce candidates.
    pub fn transaction_history(
        &self,
        hash: &str,
        chain: Option<&str>,
        kind: &str,
        limit: usize,
        offset: usize,
    ) -> Result<Option<TransactionHistory>, AnalyticsError> {
        if !(1..=1000).contains(&limit)
            || offset > 10_000_000
            || !["lifecycle", "replacements"].contains(&kind)
        {
            return Err(AnalyticsError::InvalidQuery(
                "invalid transaction history pagination",
            ));
        }
        let lease = self.acquire()?;
        let conn = lease.connection.as_ref().expect("leased connection");
        let Some(tx) = find_transaction(conn, hash, chain)? else {
            return Ok(None);
        };
        let sql = if kind == "lifecycle" {
            "SELECT observed_at_ms, original_observed_at_ms, source, block_number, block_timestamp_ms,
             original_delay_ms FROM transaction_observations WHERE chain_id = ?1 AND tx_hash = lower(?2)
             ORDER BY observed_at_ms, source NULLS LAST, block_number NULLS LAST"
        } else {
            "SELECT * FROM transactions WHERE chain_id = ?1 AND sender = ?3 AND nonce = ?4 AND tx_hash != lower(?2)
             ORDER BY observed_at_ms, tx_hash"
        };
        let sql = format!(
            "SELECT * FROM ({sql}) t LIMIT {} OFFSET {}",
            limit + 1,
            offset
        );
        let mut stmt = conn.prepare(&sql)?;
        let raw = if kind == "lifecycle" {
            json_rows(&mut stmt, params![tx.chain_id, hash])?
        } else {
            json_rows(&mut stmt, params![tx.chain_id, hash, tx.sender, tx.nonce])?
        };
        let more = raw.len() > limit;
        let rows = raw.into_iter().take(limit).collect();
        Ok(Some(TransactionHistory {
            transaction: tx,
            page: HistoricalPage {
                rows,
                next_offset: more.then_some(offset + limit),
            },
        }))
    }
    pub fn transactions(
        &self,
        f: TransactionFilter<'_>,
    ) -> Result<TransactionPage, AnalyticsError> {
        self.transaction_page(f, true)
    }

    /// Fetch a bounded export batch without repeating the total count.
    pub fn transaction_batch(
        &self,
        f: TransactionFilter<'_>,
    ) -> Result<TransactionPage, AnalyticsError> {
        self.transaction_page(f, false)
    }

    fn transaction_page(
        &self,
        f: TransactionFilter<'_>,
        count: bool,
    ) -> Result<TransactionPage, AnalyticsError> {
        if !(1..=10_000).contains(&f.limit)
            || f.offset > i64::MAX as usize
            || f.start_ms.is_some_and(|v| v < 0)
            || f.end_ms.is_some_and(|v| v < 0)
            || matches!((f.start_ms, f.end_ms), (Some(a), Some(b)) if a >= b)
            || f.min_duration_ms.is_some_and(|v| v < 0)
            || f.max_duration_ms.is_some_and(|v| v < 0)
            || matches!((f.min_duration_ms, f.max_duration_ms), (Some(a), Some(b)) if a > b)
            || f.min_fee.is_some_and(|v| !valid_decimal(v))
            || f.max_fee.is_some_and(|v| !valid_decimal(v))
            || matches!((f.min_fee, f.max_fee), (Some(a), Some(b)) if (a.len(), a) > (b.len(), b))
            || f.hash.is_some_and(|v| !valid_hash(v))
            || f.tx_type
                .is_some_and(|v| !["0", "1", "2", "3", "4", "unknown"].contains(&v))
            || f.outcome.is_some_and(|v| {
                !["included", "unknown_outcome", "conflicting_block_metadata"].contains(&v)
            })
        {
            return Err(AnalyticsError::InvalidQuery(
                "invalid transaction filters or pagination",
            ));
        }
        let order = match f.sort {
            "" | "observed_at_ms" => "observed_at_ms",
            "fee_cap_wei" => "length(fee_cap_wei)",
            "priority_fee_wei" => "length(priority_fee_wei)",
            "gas_limit" => "length(gas_limit)",
            "duration_lower_bound_ms" => "duration_lower_bound_ms",
            "block_number" => "block_number",
            "tx_type" => "tx_type",
            "outcome" => "outcome",
            "tx_hash" => "tx_hash",
            "source_count" => "source_count",
            "label_quality" => "label_quality",
            _ => return Err(AnalyticsError::InvalidQuery("unsupported transaction sort")),
        };
        let direction = if f.descending { "DESC" } else { "ASC" };
        let secondary = match f.sort {
            "fee_cap_wei" => format!(", fee_cap_wei {direction} NULLS LAST"),
            "priority_fee_wei" => format!(", priority_fee_wei {direction} NULLS LAST"),
            "gas_limit" => format!(", gas_limit {direction} NULLS LAST"),
            _ => String::new(),
        };
        let condition = "WHERE (CAST(?1 AS BIGINT) IS NULL OR observed_at_ms >= ?1)
            AND (CAST(?2 AS BIGINT) IS NULL OR observed_at_ms < ?2)
            AND (CAST(?3 AS VARCHAR) IS NULL OR (length(fee_cap_wei), fee_cap_wei) >= (length(?3), ?3))
            AND (CAST(?4 AS VARCHAR) IS NULL OR (length(fee_cap_wei), fee_cap_wei) <= (length(?4), ?4))
            AND (CAST(?5 AS VARCHAR) IS NULL OR coalesce(tx_type, 'unknown') = ?5)
            AND (CAST(?6 AS VARCHAR) IS NULL OR outcome = ?6)
            AND (CAST(?7 AS BIGINT) IS NULL OR duration_lower_bound_ms >= ?7)
            AND (CAST(?8 AS BIGINT) IS NULL OR duration_lower_bound_ms <= ?8)
            AND (CAST(?9 AS VARCHAR) IS NULL OR tx_hash = lower(?9))";
        let lease = self.acquire()?;
        let conn = lease.connection.as_ref().expect("leased connection");
        let args = params![
            f.start_ms,
            f.end_ms,
            f.min_fee,
            f.max_fee,
            f.tx_type,
            f.outcome,
            f.min_duration_ms,
            f.max_duration_ms,
            f.hash
        ];
        let total = if count {
            conn.query_row(
                &format!("SELECT count(*) FROM transactions {condition}"),
                args,
                |r| r.get(0),
            )?
        } else {
            0
        };
        let mut stmt = conn.prepare(&format!(
            "SELECT {COLUMNS} FROM transactions {condition} ORDER BY {order} {direction} NULLS LAST{secondary},
             chain_id, tx_hash LIMIT {} OFFSET {}", f.limit, f.offset
        ))?;
        let rows = stmt
            .query_map(args, transaction)?
            .collect::<duckdb::Result<Vec<_>>>()?;
        Ok(TransactionPage { rows, total })
    }

    pub fn transaction_detail(
        &self,
        hash: &str,
        chain: Option<&str>,
    ) -> Result<Option<TransactionDetail>, AnalyticsError> {
        let lease = self.acquire()?;
        let conn = lease.connection.as_ref().expect("leased connection");
        let Some(tx) = find_transaction(conn, hash, chain)? else {
            return Ok(None);
        };
        let mut stmt = conn.prepare("SELECT observed_at_ms, original_observed_at_ms, source, block_number,
            block_timestamp_ms, original_delay_ms FROM transaction_observations
            WHERE chain_id = ?1 AND tx_hash = lower(?2) ORDER BY observed_at_ms, source NULLS LAST LIMIT 1001")?;
        let mut observations = stmt
            .query_map(params![tx.chain_id, hash], |r| {
                Ok(Observation {
                    observed_at_ms: r.get(0)?,
                    original_observed_at_ms: r.get(1)?,
                    source: r.get(2)?,
                    block_number: r.get(3)?,
                    block_timestamp_ms: r.get(4)?,
                    original_delay_ms: r.get(5)?,
                })
            })?
            .collect::<duckdb::Result<Vec<_>>>()?;
        let observations_truncated = observations.len() > 1000;
        observations.truncate(1000);
        let mut family = Vec::new();
        if let (Some(sender), Some(nonce)) = (&tx.sender, &tx.nonce) {
            let mut stmt = conn.prepare(&format!("SELECT {COLUMNS} FROM transactions
                WHERE chain_id = ?1 AND sender = ?2 AND nonce = ?3 ORDER BY observed_at_ms, tx_hash LIMIT 1001"))?;
            family = stmt
                .query_map(params![tx.chain_id, sender, nonce], transaction)?
                .collect::<duckdb::Result<Vec<_>>>()?;
        }
        let family_truncated = family.len() > 1000;
        family.truncate(1000);
        let bucket = tx.observed_at_ms / 60_000 * 60_000;
        let mut stmt = conn.prepare(
            "SELECT sum(observed_transactions)::BIGINT, sum(included_transactions)::BIGINT
            FROM summary_minute WHERE bucket = ?1 AND chain_id = ?2",
        )?;
        let (observed, included): (Option<i64>, Option<i64>) =
            stmt.query_row(params![bucket, tx.chain_id], |r| Ok((r.get(0)?, r.get(1)?)))?;
        let congestion =
            observed
                .zip(included)
                .map(
                    |(observed_transactions, included_transactions)| Congestion {
                        bucket_ms: bucket,
                        observed_transactions,
                        included_transactions,
                    },
                );
        Ok(Some(TransactionDetail {
            transaction: tx,
            observations,
            observations_truncated,
            family,
            family_truncated,
            congestion,
        }))
    }
}
