//! Historical network and dataset queries over the published snapshot.
use super::{AnalyticsError, AnalyticsStore};
use duckdb::{Params, Statement, params, types::ValueRef};
use serde::Serialize;
use serde_json::Value;

const MINUTE: i64 = 60_000;
const DAY: i64 = 86_400_000;

// Historical queries return scalar columns only.
pub(super) fn json_rows<P: Params>(
    stmt: &mut Statement<'_>,
    args: P,
) -> duckdb::Result<Vec<Value>> {
    let mut rows = stmt.query(args)?;
    let names = rows.as_ref().expect("query statement").column_names();
    let mut result = Vec::new();
    while let Some(row) = rows.next()? {
        let mut object = serde_json::Map::new();
        for (index, name) in names.iter().enumerate() {
            let value = match row.get_ref(index)? {
                ValueRef::Null => Value::Null,
                ValueRef::Boolean(v) => v.into(),
                ValueRef::TinyInt(v) => v.into(),
                ValueRef::SmallInt(v) => v.into(),
                ValueRef::Int(v) => v.into(),
                ValueRef::BigInt(v) => v.into(),
                ValueRef::UTinyInt(v) => v.into(),
                ValueRef::USmallInt(v) => v.into(),
                ValueRef::UInt(v) => v.into(),
                ValueRef::UBigInt(v) => v.into(),
                ValueRef::HugeInt(v) => i64::try_from(v)
                    .map(Value::from)
                    .unwrap_or_else(|_| v.to_string().into()),
                ValueRef::UHugeInt(v) => u64::try_from(v)
                    .map(Value::from)
                    .unwrap_or_else(|_| v.to_string().into()),
                ValueRef::Float(v) => (v as f64).into(),
                ValueRef::Double(v) => v.into(),
                ValueRef::Text(v) => String::from_utf8_lossy(v).into_owned().into(),
                _ => return Err(duckdb::Error::InvalidQuery),
            };
            object.insert(name.clone(), value);
        }
        result.push(Value::Object(object));
    }
    Ok(result)
}

#[derive(Debug, Serialize)]
pub struct HistoricalPage {
    pub rows: Vec<Value>,
    pub next_offset: Option<usize>,
}

pub struct HistoryRange<'a> {
    pub start_ms: i64,
    pub end_ms: i64,
    pub chain: Option<&'a str>,
    pub resolution: &'a str,
    pub limit: usize,
    pub offset: usize,
}

impl HistoryRange<'_> {
    fn validate(&self, daily: bool) -> Result<i64, AnalyticsError> {
        let width = match self.resolution {
            "minute" if !daily => MINUTE,
            "hour" if !daily => 60 * MINUTE,
            "day" => DAY,
            _ => return Err(AnalyticsError::InvalidQuery("unsupported resolution")),
        };
        let alignment = if daily { DAY } else { MINUTE };
        let max_range = if daily { 366 * DAY } else { 31 * DAY };
        if self.start_ms < 0
            || self.end_ms <= self.start_ms
            || self.end_ms - self.start_ms > max_range
            || self.start_ms % alignment != 0
            || self.end_ms % alignment != 0
            || !(1..=1000).contains(&self.limit)
            || self.offset > 10_000_000
            || self.chain.is_some_and(|v| v.is_empty() || v.len() > 128)
        {
            return Err(AnalyticsError::InvalidQuery(
                "invalid historical range or pagination",
            ));
        }
        Ok(width)
    }
}

impl AnalyticsStore {
    fn history_rows(
        &self,
        range: &HistoryRange<'_>,
        width: i64,
        sql: &str,
    ) -> Result<HistoricalPage, AnalyticsError> {
        let lease = self.acquire()?;
        let conn = lease.connection.as_ref().expect("leased connection");
        let query = format!(
            "WITH options AS (SELECT ?1::BIGINT AS start_ms, ?2::BIGINT AS end_ms,
             ?3::VARCHAR AS chain, ?4::BIGINT AS width)
             SELECT * FROM ({sql}) result
             LIMIT {} OFFSET {}",
            range.limit + 1,
            range.offset
        );
        let mut stmt = conn.prepare(&query)?;
        let raw = json_rows(
            &mut stmt,
            params![range.start_ms, range.end_ms, range.chain, width],
        )?;
        let more = raw.len() > range.limit;
        let rows = raw.into_iter().take(range.limit).collect();
        Ok(HistoricalPage {
            rows,
            next_offset: more.then_some(range.offset + range.limit),
        })
    }

    pub fn network(
        &self,
        metric: &str,
        range: HistoryRange<'_>,
    ) -> Result<HistoricalPage, AnalyticsError> {
        let width = range.validate(false)?;
        let sql = match metric {
            "overview" | "arrival-rate" => "
                SELECT (s.bucket // o.width) * o.width AS bucket_ms,
                    CAST(sum(s.observed_transactions) AS BIGINT) AS observed_transactions,
                    CAST(sum(s.included_transactions) AS BIGINT) AS included_transactions,
                    CAST(sum(s.unknown_outcome_transactions) AS BIGINT) AS unknown_outcome_transactions,
                    sum(s.observed_transactions) * 1000.0 /
                      (least(o.end_ms, bucket_ms + o.width)
                        - greatest(o.start_ms, bucket_ms)) AS observed_records_per_second,
                    sum(s.included_transactions) * 1.0 / nullif(sum(s.observed_transactions), 0) AS reported_inclusion_share
                FROM summary_minute s CROSS JOIN options o
                WHERE s.bucket >= o.start_ms AND s.bucket < o.end_ms AND (o.chain IS NULL OR s.chain_id = o.chain)
                GROUP BY bucket_ms, o.start_ms, o.end_ms, o.width ORDER BY bucket_ms",
            "congestion" => "
                SELECT (p.bucket // o.width) * o.width AS bucket_ms,
                    CAST(coalesce(sum(p.records) FILTER (WHERE p.kind = 'arrival'), 0) AS BIGINT) AS arrivals,
                    CAST(coalesce(sum(p.records) FILTER (WHERE p.kind = 'inclusion'), 0) AS BIGINT) AS inclusions,
                    sum(p.gas) FILTER (WHERE p.kind = 'arrival') AS arrival_gas_limit,
                    sum(p.gas) FILTER (WHERE p.kind = 'inclusion') AS inclusion_gas_limit,
                    CAST(coalesce(sum(p.gas_known) FILTER (WHERE p.kind = 'arrival'), 0) AS BIGINT) AS arrival_gas_known,
                    CAST(coalesce(sum(p.gas_known) FILTER (WHERE p.kind = 'inclusion'), 0) AS BIGINT) AS inclusion_gas_known
                FROM pressure_events p CROSS JOIN options o
                WHERE p.bucket >= o.start_ms AND p.bucket < o.end_ms AND (o.chain IS NULL OR p.chain_id = o.chain)
                GROUP BY bucket_ms ORDER BY bucket_ms",
            "fee-distribution" => "
                SELECT (p.bucket // o.width) * o.width AS bucket_ms, p.fee_band,
                    CAST(coalesce(sum(p.records) FILTER (WHERE p.kind = 'arrival'), 0) AS BIGINT) AS arrivals,
                    CAST(coalesce(sum(p.records) FILTER (WHERE p.kind = 'inclusion'), 0) AS BIGINT) AS inclusions
                FROM pressure_events p CROSS JOIN options o
                WHERE p.bucket >= o.start_ms AND p.bucket < o.end_ms AND (o.chain IS NULL OR p.chain_id = o.chain)
                GROUP BY bucket_ms, p.fee_band ORDER BY bucket_ms, p.fee_band",
            "sources" => "
                SELECT (p.bucket // o.width) * o.width AS bucket_ms, p.source,
                    CAST(coalesce(sum(p.records) FILTER (WHERE p.kind = 'arrival'), 0) AS BIGINT) AS arrivals,
                    CAST(coalesce(sum(p.records) FILTER (WHERE p.kind = 'inclusion'), 0) AS BIGINT) AS inclusions
                FROM pressure_events p CROSS JOIN options o
                WHERE p.bucket >= o.start_ms AND p.bucket < o.end_ms AND (o.chain IS NULL OR p.chain_id = o.chain)
                GROUP BY bucket_ms, p.source ORDER BY bucket_ms, p.source",
            "inclusion-times" => "
                SELECT (t.observed_at_ms // o.width) * o.width AS bucket_ms,
                    count(*) AS observation_records,
                    count(*) FILTER (WHERE t.original_delay_ms >= 0) AS valid_delays,
                    count(*) FILTER (WHERE t.original_delay_ms < 0) AS ambiguous_delays,
                    avg(t.original_delay_ms) FILTER (WHERE t.original_delay_ms >= 0) AS mean_delay_ms,
                    quantile_cont(t.original_delay_ms, 0.5) FILTER (WHERE t.original_delay_ms >= 0) AS p50_delay_ms,
                    quantile_cont(t.original_delay_ms, 0.9) FILTER (WHERE t.original_delay_ms >= 0) AS p90_delay_ms
                FROM transaction_observations t CROSS JOIN options o
                WHERE t.observed_at_ms >= o.start_ms AND t.observed_at_ms < o.end_ms
                  AND t.block_number IS NOT NULL AND (o.chain IS NULL OR t.chain_id = o.chain)
                GROUP BY bucket_ms ORDER BY bucket_ms",
            _ => return Err(AnalyticsError::InvalidQuery("unsupported network metric")),
        };
        self.history_rows(&range, width, sql)
    }

    pub fn data_days(
        &self,
        metric: &str,
        range: HistoryRange<'_>,
    ) -> Result<HistoricalPage, AnalyticsError> {
        let width = range.validate(true)?;
        let fields = match metric {
            "coverage" => {
                "s.observed_transactions, s.included_transactions, s.unknown_outcome_transactions"
            }
            "quality" => {
                "s.observed_transactions, s.ambiguous_delay_transactions, s.nonnegative_delay_count,
                s.mean_delay_ms, s.delay_p50_ms, s.delay_p90_ms"
            }
            _ => return Err(AnalyticsError::InvalidQuery("unsupported data metric")),
        };
        let sql = format!("
            SELECT s.bucket AS day_ms, s.chain_id, {fields}
            FROM summary_day s CROSS JOIN options o
            WHERE s.bucket >= o.start_ms AND s.bucket < o.end_ms AND (o.chain IS NULL OR s.chain_id = o.chain)
            ORDER BY s.bucket, s.chain_id NULLS LAST");
        self.history_rows(&range, width, &sql)
    }

    pub fn manifest(&self) -> Result<Value, AnalyticsError> {
        let lease = self.acquire()?;
        let conn = lease.connection.as_ref().expect("leased connection");
        let raw: String = conn.query_row(
            "SELECT CAST(manifest AS VARCHAR) FROM data_metadata LIMIT 1",
            [],
            |r| r.get(0),
        )?;
        serde_json::from_str(&raw)
            .map_err(|_| AnalyticsError::InvalidQuery("invalid snapshot manifest"))
    }
}
