//! HTTP handlers for the transaction explorer.
use super::*;
use analytics::{Transaction, TransactionFilter, TransactionPage};
use axum::{body::Body, extract::Path};
use futures_util::stream;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Search {
    start_ms: Option<i64>,
    end_ms: Option<i64>,
    min_fee: Option<String>,
    max_fee: Option<String>,
    tx_type: Option<String>,
    outcome: Option<String>,
    min_duration_ms: Option<i64>,
    max_duration_ms: Option<i64>,
    hash: Option<String>,
    sort: Option<String>,
    descending: Option<bool>,
    offset: Option<usize>,
    limit: Option<usize>,
    format: Option<String>,
}

impl Search {
    fn filter(&self, offset: usize, limit: usize) -> TransactionFilter<'_> {
        TransactionFilter {
            start_ms: self.start_ms,
            end_ms: self.end_ms,
            min_fee: self.min_fee.as_deref(),
            max_fee: self.max_fee.as_deref(),
            tx_type: self.tx_type.as_deref(),
            outcome: self.outcome.as_deref(),
            min_duration_ms: self.min_duration_ms,
            max_duration_ms: self.max_duration_ms,
            hash: self.hash.as_deref(),
            sort: self.sort.as_deref().unwrap_or("observed_at_ms"),
            descending: self.descending.unwrap_or(true),
            offset,
            limit,
        }
    }
}

const FIELDS: [&str; 12] = [
    "chain_id",
    "tx_hash",
    "observed_at_ms",
    "tx_type",
    "fee_cap_wei",
    "priority_fee_wei",
    "gas_limit",
    "outcome",
    "duration_lower_bound_ms",
    "block_number",
    "source_count",
    "label_quality",
];

fn csv_rows(rows: Vec<Transaction>) -> String {
    let mut result = String::new();
    for row in rows {
        let value = serde_json::to_value(row).expect("transaction serializes");
        let cells: Vec<String> = FIELDS
            .iter()
            .map(|field| {
                let text = match &value[*field] {
                    serde_json::Value::Null => String::new(),
                    serde_json::Value::String(s) => s.clone(),
                    v => v.to_string(),
                };
                let safe = if text.starts_with(['=', '+', '-', '@', '\t', '\r']) {
                    format!("'{text}")
                } else {
                    text
                };
                format!("\"{}\"", safe.replace('"', "\"\""))
            })
            .collect();
        result.push_str(&cells.join(","));
        result.push_str("\r\n");
    }
    result
}

pub async fn search(
    State(store): State<Option<Arc<AnalyticsStore>>>,
    Query(q): Query<Search>,
) -> Result<axum::response::Response, (StatusCode, String)> {
    let store = store.ok_or_else(replay_unavailable)?;
    let csv = match q.format.as_deref() {
        None | Some("json") => false,
        Some("csv") => true,
        _ => return Err((StatusCode::BAD_REQUEST, "unsupported export format".into())),
    };
    if (!csv && q.limit.is_some_and(|v| v > 100))
        || (csv && (q.offset.unwrap_or(0) != 0 || q.limit.is_some()))
    {
        return Err((
            StatusCode::BAD_REQUEST,
            "invalid page size or export pagination".into(),
        ));
    }
    if !csv {
        let page = tokio::task::spawn_blocking(move || {
            store.transactions(q.filter(q.offset.unwrap_or(0), q.limit.unwrap_or(50)))
        })
        .await
        .map_err(|_| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                "transaction query failed".into(),
            )
        })?
        .map_err(replay_error)?;
        return Ok(Json(page).into_response());
    }
    const BATCH: usize = 10_000;
    // Validate the query before sending response headers.
    let first_store = Arc::clone(&store);
    let (q, first): (Search, TransactionPage) = tokio::task::spawn_blocking(move || {
        first_store
            .transaction_batch(q.filter(0, BATCH))
            .map(|page| (q, page))
    })
    .await
    .map_err(|_| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            "transaction export failed".into(),
        )
    })?
    .map_err(replay_error)?;
    let (sender, receiver) = tokio::sync::mpsc::channel(2);
    tokio::task::spawn_blocking(move || {
        if sender
            .blocking_send(Ok(format!("{}\r\n", FIELDS.join(","))))
            .is_err()
        {
            return;
        }
        let mut page = first;
        let mut offset = 0;
        loop {
            let count = page.rows.len();
            if sender.blocking_send(Ok(csv_rows(page.rows))).is_err() || count < BATCH {
                return;
            }
            offset += count;
            match store.transaction_batch(q.filter(offset, BATCH)) {
                Ok(next) => page = next,
                Err(_) => {
                    let _ = sender
                        .blocking_send(Err(std::io::Error::other("transaction export failed")));
                    return;
                }
            }
        }
    });
    let stream = stream::unfold(receiver, |mut receiver| async move {
        receiver.recv().await.map(|item| (item, receiver))
    });
    Ok((
        [
            (header::CONTENT_TYPE, "text/csv; charset=utf-8"),
            (
                header::CONTENT_DISPOSITION,
                "attachment; filename=transactions.csv",
            ),
            (header::CACHE_CONTROL, "no-store"),
        ],
        Body::from_stream(stream),
    )
        .into_response())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DetailQuery {
    chain: Option<String>,
}

pub async fn detail(
    State(store): State<Option<Arc<AnalyticsStore>>>,
    Path(hash): Path<String>,
    Query(q): Query<DetailQuery>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let store = store.ok_or_else(replay_unavailable)?;
    let result =
        tokio::task::spawn_blocking(move || store.transaction_detail(&hash, q.chain.as_deref()))
            .await
            .map_err(|_| {
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "transaction query failed".into(),
                )
            })?
            .map_err(replay_error)?;
    result.map(|value| Json(serde_json::json!(value))).ok_or((
        StatusCode::NOT_FOUND,
        "transaction not found in the published observations".into(),
    ))
}
