//! Bounded, read-only queries over published Blocksignal DuckDB snapshots.

use duckdb::{AccessMode, Config, Connection, params};
use serde::Serialize;
use std::{
    path::{Path, PathBuf},
    sync::{Condvar, Mutex},
    time::Duration,
};
use thiserror::Error;

pub const MAX_QUERY_ROWS: usize = 10_000;
const ACQUIRE_TIMEOUT: Duration = Duration::from_secs(5);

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
