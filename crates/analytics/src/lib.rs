//! Bounded, read-only queries over published Blocksignal DuckDB snapshots.

use duckdb::{AccessMode, Config, Connection, params};
use serde::Serialize;
use std::{
    path::{Path, PathBuf},
    sync::{Condvar, Mutex},
    time::Duration,
};
use thiserror::Error;

mod historical;
mod transactions;
pub use historical::{HistoricalPage, HistoryRange};
pub use transactions::{Transaction, TransactionDetail, TransactionFilter, TransactionPage};

pub const MAX_QUERY_ROWS: usize = 10_000;
pub const MAX_REPLAY_ROWS: usize = 5_000;
const ACQUIRE_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_REPLAY_RANGE_MS: i64 = 6 * 60 * 60 * 1_000;
const MAX_BLOCK_RANGE_MS: i64 = 7 * 24 * 60 * 60 * 1_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Resolution {
    Second,
    Minute,
    Hour,
    Day,
    Block,
}

impl Resolution {
    fn table(self) -> &'static str {
        match self {
            Self::Second => "summary_second",
            Self::Minute => "summary_minute",
            Self::Hour => "summary_hour",
            Self::Day => "summary_day",
            Self::Block => "summary_block",
        }
    }

    fn width(self) -> i64 {
        match self {
            Self::Second => 1_000,
            Self::Minute => 60_000,
            Self::Hour => 3_600_000,
            Self::Day => 86_400_000,
            Self::Block => 1,
        }
    }
}

#[derive(Debug, Error)]
pub enum AnalyticsError {
    #[error("snapshot database not found: {0}")]
    MissingSnapshot(PathBuf),
    #[error("connection count must be between 1 and 64")]
    InvalidPoolSize,
    #[error("invalid query: {0}")]
    InvalidQuery(&'static str),
    #[error("all analytics connections are busy")]
    PoolTimeout,
    #[error(transparent)]
    Database(#[from] duckdb::Error),
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SummaryRow {
    pub bucket: i64,
    pub chain_id: Option<String>,
    pub observation_date: String,
    pub observed_transactions: i64,
    pub included_transactions: i64,
    pub unknown_outcome_transactions: i64,
    pub ambiguous_delay_transactions: i64,
    pub nonnegative_delay_count: i64,
    pub mean_delay_ms: Option<f64>,
    pub delay_p50_ms: Option<f64>,
    pub delay_p90_ms: Option<f64>,
    pub first_observed_at_ms: i64,
    pub last_observed_at_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct QueryResult {
    pub resolution: Resolution,
    pub truncated: bool,
    pub rows: Vec<SummaryRow>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ReplayEvent {
    pub bucket: i64,
    pub event_kind: String,
    pub tx_type: String,
    pub fee_band: String,
    pub event_count: i64,
    pub included_count: i64,
    pub unknown_count: i64,
    pub ambiguous_count: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ReplayBlock {
    pub timestamp_ms: i64,
    pub block_number: i64,
    pub observed_transactions: i64,
    pub chain_count: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ReplayPeriod {
    pub date: String,
    pub start_ms: i64,
    pub end_ms: i64,
    pub events: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PressureCell {
    pub bucket: i64,
    pub fee_band: i32,
    pub arrivals: i64,
    pub inclusions: i64,
    pub arrival_gas: f64,
    pub inclusion_gas: f64,
    pub arrival_gas_known: i64,
    pub inclusion_gas_known: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PressureSource {
    pub source: String,
    pub arrivals: i64,
    pub inclusions: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PressureResult {
    pub bucket_width_ms: i64,
    pub cells: Vec<PressureCell>,
    pub sources: Vec<PressureSource>,
    pub sources_truncated: bool,
}

/// A fixed pool of independent connections to one immutable snapshot.
/// Open a new store when a new snapshot is published.
pub struct AnalyticsStore {
    connections: Mutex<Vec<Connection>>,
    available: Condvar,
}

impl AnalyticsStore {
    /// Open the database file read-only. Do not replace it while this store is in use.
    pub fn open(
        database: impl AsRef<Path>,
        connection_count: usize,
    ) -> Result<Self, AnalyticsError> {
        if !(1..=64).contains(&connection_count) {
            return Err(AnalyticsError::InvalidPoolSize);
        }
        let path = database.as_ref();
        if !path.is_file() {
            return Err(AnalyticsError::MissingSnapshot(path.to_owned()));
        }
        let config = Config::default()
            .access_mode(AccessMode::ReadOnly)?
            .enable_autoload_extension(false)?
            .enable_external_access(false)?;
        let first = Connection::open_with_flags(path, config)?;
        // Fail at startup if this is not a compatible published store.
        for resolution in [
            Resolution::Second,
            Resolution::Minute,
            Resolution::Hour,
            Resolution::Day,
            Resolution::Block,
        ] {
            first.prepare(&format!(
                "SELECT bucket, chain_id, observation_date, observed_transactions, included_transactions, \
                 unknown_outcome_transactions, ambiguous_delay_transactions, nonnegative_delay_count, mean_delay_ms, \
                 delay_p50_ms, delay_p90_ms, first_observed_at_ms, last_observed_at_ms FROM {} LIMIT 0",
                resolution.table()
            ))?;
        }
        first.prepare("SELECT bucket, event_kind, tx_type, fee_band, event_count, included_count, unknown_count, ambiguous_count FROM replay_events LIMIT 0")?;
        first.prepare("SELECT timestamp_ms, block_number, observed_transactions, chain_count FROM replay_blocks LIMIT 0")?;
        first.prepare("SELECT bucket, kind, fee_band, tx_type, source, records, gas, gas_known FROM pressure_events LIMIT 0")?;
        first.prepare("SELECT chain_id, tx_hash, observed_at_ms, sender, nonce, fee_cap_wei FROM transactions LIMIT 0")?;
        first.prepare("SELECT chain_id, tx_hash, observed_at_ms, source FROM transaction_observations LIMIT 0")?;
        first.prepare("SELECT chain_id FROM pressure_events LIMIT 0")?;
        first.prepare("SELECT manifest FROM data_metadata LIMIT 0")?;
        let mut connections = Vec::with_capacity(connection_count);
        for _ in 1..connection_count {
            connections.push(first.try_clone()?);
        }
        connections.push(first);
        Ok(Self {
            connections: Mutex::new(connections),
            available: Condvar::new(),
        })
    }

    fn acquire(&self) -> Result<Lease<'_>, AnalyticsError> {
        let lock = self.connections.lock().unwrap_or_else(|e| e.into_inner());
        let (mut lock, _) = self
            .available
            .wait_timeout_while(lock, ACQUIRE_TIMEOUT, |connections| connections.is_empty())
            .unwrap_or_else(|e| e.into_inner());
        let connection = lock.pop().ok_or(AnalyticsError::PoolTimeout)?;
        Ok(Lease {
            store: self,
            connection: Some(connection),
        })
    }

    /// Query bucket starts in [start, end), in UTC milliseconds or block numbers.
    /// The range and returned rows are both bounded. Chain IDs are bound parameters.
    pub fn query(
        &self,
        resolution: Resolution,
        start: i64,
        end: i64,
        chain_id: Option<&str>,
        limit: usize,
    ) -> Result<QueryResult, AnalyticsError> {
        if start < 0 || end <= start || end - start > resolution.width() * MAX_QUERY_ROWS as i64 {
            return Err(AnalyticsError::InvalidQuery(
                "range is outside the supported bounds",
            ));
        }
        if !(1..=MAX_QUERY_ROWS).contains(&limit) {
            return Err(AnalyticsError::InvalidQuery(
                "limit must be between 1 and 10000",
            ));
        }
        if chain_id.is_some_and(|id| id.len() > 128) {
            return Err(AnalyticsError::InvalidQuery("chain ID exceeds 128 bytes"));
        }
        let lease = self.acquire()?;
        let connection = lease.connection.as_ref().expect("leased connection");
        let sql = format!(
            "SELECT bucket, chain_id, CAST(observation_date AS VARCHAR), observed_transactions, included_transactions, \
             unknown_outcome_transactions, ambiguous_delay_transactions, nonnegative_delay_count, mean_delay_ms, \
             delay_p50_ms, delay_p90_ms, first_observed_at_ms, last_observed_at_ms FROM {} \
             WHERE bucket >= ?1 AND bucket < ?2 AND (CAST(?3 AS VARCHAR) IS NULL OR chain_id = ?3) \
             ORDER BY bucket, chain_id NULLS LAST LIMIT ?4",
            resolution.table()
        );
        let mut statement = connection.prepare(&sql)?;
        let mapped =
            statement.query_map(params![start, end, chain_id, (limit + 1) as i64], |row| {
                Ok(SummaryRow {
                    bucket: row.get(0)?,
                    chain_id: row.get(1)?,
                    observation_date: row.get(2)?,
                    observed_transactions: row.get(3)?,
                    included_transactions: row.get(4)?,
                    unknown_outcome_transactions: row.get(5)?,
                    ambiguous_delay_transactions: row.get(6)?,
                    nonnegative_delay_count: row.get(7)?,
                    mean_delay_ms: row.get(8)?,
                    delay_p50_ms: row.get(9)?,
                    delay_p90_ms: row.get(10)?,
                    first_observed_at_ms: row.get(11)?,
                    last_observed_at_ms: row.get(12)?,
                })
            })?;
        let mut rows = mapped.collect::<duckdb::Result<Vec<_>>>()?;
        let truncated = rows.len() > limit;
        rows.truncate(limit);
        Ok(QueryResult {
            resolution,
            truncated,
            rows,
        })
    }

    pub fn replay_periods(&self) -> Result<Vec<ReplayPeriod>, AnalyticsError> {
        Ok(self.replay_periods_page(1000, 0)?.0)
    }

    pub fn replay_periods_page(
        &self,
        limit: usize,
        offset: usize,
    ) -> Result<(Vec<ReplayPeriod>, bool), AnalyticsError> {
        if !(1..=1000).contains(&limit) || offset > 10_000_000 {
            return Err(AnalyticsError::InvalidQuery(
                "invalid replay period pagination",
            ));
        }
        let lease = self.acquire()?;
        let connection = lease.connection.as_ref().expect("leased connection");
        let mut statement = connection.prepare(&format!(
            "SELECT CAST(DATE '1970-01-01' + CAST(bucket // 86400000 AS INTEGER) AS VARCHAR), \
             min(bucket), max(bucket) + 60000, sum(event_count) \
             FROM replay_events GROUP BY bucket // 86400000 ORDER BY bucket // 86400000 LIMIT {} OFFSET {offset}", limit + 1
        ))?;
        let rows = statement
            .query_map([], |row| {
                Ok(ReplayPeriod {
                    date: row.get(0)?,
                    start_ms: row.get(1)?,
                    end_ms: row.get(2)?,
                    events: row.get(3)?,
                })
            })?
            .collect::<duckdb::Result<Vec<_>>>()?;
        let more = rows.len() > limit;
        Ok((rows.into_iter().take(limit).collect(), more))
    }

    /// Aggregate at most 120 time columns and ten logarithmic fee bands.
    pub fn pressure(
        &self,
        start: i64,
        end: i64,
        min_band: i32,
        max_band: i32,
        tx_type: Option<&str>,
        source: Option<&str>,
    ) -> Result<PressureResult, AnalyticsError> {
        if start < 0
            || end <= start
            || start % 60_000 != 0
            || end % 60_000 != 0
            || end - start > 86_400_000
            || !(0..=9).contains(&min_band)
            || !(min_band..=9).contains(&max_band)
        {
            return Err(AnalyticsError::InvalidQuery(
                "pressure range must be at most one day with bands from 0 to 9",
            ));
        }
        if tx_type.is_some_and(|v| !["0", "1", "2", "3", "4", "unknown"].contains(&v))
            || source.is_some_and(|v| v.len() > 1024)
        {
            return Err(AnalyticsError::InvalidQuery("invalid pressure filter"));
        }
        let width = (((end - start + 120 * 60_000 - 1) / (120 * 60_000)).max(1)) * 60_000;
        let lease = self.acquire()?;
        let connection = lease.connection.as_ref().expect("leased connection");
        let mut cells = connection.prepare(
            "SELECT ?1 + ((bucket - ?1) // ?3) * ?3 AS time_bucket, fee_band, \
             CAST(sum(records) FILTER (WHERE kind = 'arrival') AS BIGINT), \
             CAST(sum(records) FILTER (WHERE kind = 'inclusion') AS BIGINT), \
             sum(gas) FILTER (WHERE kind = 'arrival'), sum(gas) FILTER (WHERE kind = 'inclusion'), \
             CAST(sum(gas_known) FILTER (WHERE kind = 'arrival') AS BIGINT), \
             CAST(sum(gas_known) FILTER (WHERE kind = 'inclusion') AS BIGINT) \
             FROM pressure_events WHERE bucket >= ?1 AND bucket < ?2 AND fee_band BETWEEN ?4 AND ?5 \
             AND (CAST(?6 AS VARCHAR) IS NULL OR tx_type = ?6) \
             AND (CAST(?7 AS VARCHAR) IS NULL OR source = ?7) \
             GROUP BY time_bucket, fee_band ORDER BY time_bucket, fee_band"
        )?;
        let cells = cells
            .query_map(
                params![start, end, width, min_band, max_band, tx_type, source],
                |r| {
                    Ok(PressureCell {
                        bucket: r.get(0)?,
                        fee_band: r.get(1)?,
                        arrivals: r.get::<_, Option<i64>>(2)?.unwrap_or(0),
                        inclusions: r.get::<_, Option<i64>>(3)?.unwrap_or(0),
                        arrival_gas: r.get::<_, Option<f64>>(4)?.unwrap_or(0.0),
                        inclusion_gas: r.get::<_, Option<f64>>(5)?.unwrap_or(0.0),
                        arrival_gas_known: r.get::<_, Option<i64>>(6)?.unwrap_or(0),
                        inclusion_gas_known: r.get::<_, Option<i64>>(7)?.unwrap_or(0),
                    })
                },
            )?
            .collect::<duckdb::Result<Vec<_>>>()?;
        // Source coverage is shown for the selected time, band and type, including other sources.
        let mut sources = connection.prepare(
            "SELECT source, CAST(coalesce(sum(records) FILTER (WHERE kind = 'arrival'), 0) AS BIGINT), \
             CAST(coalesce(sum(records) FILTER (WHERE kind = 'inclusion'), 0) AS BIGINT) \
             FROM pressure_events WHERE bucket >= ?1 AND bucket < ?2 AND fee_band BETWEEN ?3 AND ?4 \
             AND (CAST(?5 AS VARCHAR) IS NULL OR tx_type = ?5) \
             GROUP BY source ORDER BY sum(records) DESC, source LIMIT 101"
        )?;
        let sources = sources
            .query_map(params![start, end, min_band, max_band, tx_type], |r| {
                Ok(PressureSource {
                    source: r.get(0)?,
                    arrivals: r.get(1)?,
                    inclusions: r.get(2)?,
                })
            })?
            .collect::<duckdb::Result<Vec<_>>>()?;
        let sources_truncated = sources.len() > 100;
        Ok(PressureResult {
            bucket_width_ms: width,
            cells,
            sources: sources.into_iter().take(100).collect(),
            sources_truncated,
        })
    }

    pub fn replay_events(
        &self,
        start: i64,
        end: i64,
        event_kind: Option<&str>,
        tx_type: Option<&str>,
        limit: usize,
    ) -> Result<(Vec<ReplayEvent>, bool), AnalyticsError> {
        self.replay_events_page(start, end, event_kind, tx_type, limit, 0)
    }

    pub fn replay_events_page(
        &self,
        start: i64,
        end: i64,
        event_kind: Option<&str>,
        tx_type: Option<&str>,
        limit: usize,
        offset: usize,
    ) -> Result<(Vec<ReplayEvent>, bool), AnalyticsError> {
        if offset > 10_000_000 {
            return Err(AnalyticsError::InvalidQuery(
                "replay offset exceeds 10000000",
            ));
        }
        if start < 0 || end <= start || end - start > MAX_REPLAY_RANGE_MS {
            return Err(AnalyticsError::InvalidQuery(
                "replay windows must be positive and at most six hours",
            ));
        }
        if !(1..=MAX_REPLAY_ROWS).contains(&limit) {
            return Err(AnalyticsError::InvalidQuery(
                "replay limit must be between 1 and 5000",
            ));
        }
        if event_kind.is_some_and(|kinds| {
            kinds.is_empty()
                || kinds
                    .split(',')
                    .any(|kind| !["arrival", "inclusion"].contains(&kind))
        }) {
            return Err(AnalyticsError::InvalidQuery(
                "event must be arrival or inclusion",
            ));
        }
        if tx_type.is_some_and(|kinds| {
            kinds.is_empty()
                || kinds
                    .split(',')
                    .any(|kind| !["0", "1", "2", "3", "4", "unknown"].contains(&kind))
        }) {
            return Err(AnalyticsError::InvalidQuery(
                "transaction type is unsupported",
            ));
        }
        let lease = self.acquire()?;
        let connection = lease.connection.as_ref().expect("leased connection");
        let mut statement = connection.prepare(&format!(
            "SELECT bucket, event_kind, tx_type, fee_band, event_count, included_count, unknown_count, ambiguous_count \
             FROM replay_events WHERE bucket >= ?1 AND bucket < ?2 \
             AND (CAST(?3 AS VARCHAR) IS NULL OR list_contains(string_split(?3, ','), event_kind)) \
             AND (CAST(?4 AS VARCHAR) IS NULL OR list_contains(string_split(?4, ','), tx_type)) \
             ORDER BY bucket, event_kind, tx_type, fee_band LIMIT ?5 OFFSET {offset}"
        ))?;
        let rows = statement
            .query_map(
                params![start, end, event_kind, tx_type, (limit + 1) as i64],
                |row| {
                    Ok(ReplayEvent {
                        bucket: row.get(0)?,
                        event_kind: row.get(1)?,
                        tx_type: row.get(2)?,
                        fee_band: row.get(3)?,
                        event_count: row.get(4)?,
                        included_count: row.get(5)?,
                        unknown_count: row.get(6)?,
                        ambiguous_count: row.get(7)?,
                    })
                },
            )?
            .collect::<duckdb::Result<Vec<_>>>()?;
        let truncated = rows.len() > limit;
        Ok((rows.into_iter().take(limit).collect(), truncated))
    }

    pub fn replay_blocks(
        &self,
        start: i64,
        end: i64,
        limit: usize,
    ) -> Result<(Vec<ReplayBlock>, bool), AnalyticsError> {
        self.replay_blocks_page(start, end, limit, 0)
    }

    pub fn replay_blocks_page(
        &self,
        start: i64,
        end: i64,
        limit: usize,
        offset: usize,
    ) -> Result<(Vec<ReplayBlock>, bool), AnalyticsError> {
        if offset > 10_000_000 {
            return Err(AnalyticsError::InvalidQuery(
                "replay offset exceeds 10000000",
            ));
        }
        if start < 0 || end <= start || end - start > MAX_BLOCK_RANGE_MS {
            return Err(AnalyticsError::InvalidQuery(
                "block range must be positive and at most seven days",
            ));
        }
        if !(1..=MAX_REPLAY_ROWS).contains(&limit) {
            return Err(AnalyticsError::InvalidQuery(
                "replay limit must be between 1 and 5000",
            ));
        }
        let lease = self.acquire()?;
        let connection = lease.connection.as_ref().expect("leased connection");
        let mut statement = connection.prepare(&format!(
            "SELECT timestamp_ms, block_number, observed_transactions, chain_count FROM replay_blocks \
             WHERE timestamp_ms >= ?1 AND timestamp_ms < ?2 ORDER BY timestamp_ms, block_number LIMIT ?3 OFFSET {offset}"
        ))?;
        let rows = statement
            .query_map(params![start, end, (limit + 1) as i64], |row| {
                Ok(ReplayBlock {
                    timestamp_ms: row.get(0)?,
                    block_number: row.get(1)?,
                    observed_transactions: row.get(2)?,
                    chain_count: row.get(3)?,
                })
            })?
            .collect::<duckdb::Result<Vec<_>>>()?;
        let truncated = rows.len() > limit;
        Ok((rows.into_iter().take(limit).collect(), truncated))
    }
}

struct Lease<'a> {
    store: &'a AnalyticsStore,
    connection: Option<Connection>,
}

impl Drop for Lease<'_> {
    fn drop(&mut self) {
        if let Some(connection) = self.connection.take() {
            self.store
                .connections
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .push(connection);
            self.store.available.notify_one();
        }
    }
}
