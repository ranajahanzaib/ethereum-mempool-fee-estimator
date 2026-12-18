//! Historical analytics, dataset status, and stateless replay sessions.
use super::*;
use analytics::HistoryRange;
use axum::extract::Path;

type ApiResult = Result<Json<serde_json::Value>, (StatusCode, String)>;

async fn run<T, F>(store: Option<Arc<AnalyticsStore>>, query: F) -> ApiResult
where
    T: Serialize + Send + 'static,
    F: FnOnce(Arc<AnalyticsStore>) -> Result<T, AnalyticsError> + Send + 'static,
{
    let store = store.ok_or_else(replay_unavailable)?;
    let result = tokio::task::spawn_blocking(move || query(store))
        .await
        .map_err(|_| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                "historical query failed".into(),
            )
        })?
        .map_err(replay_error)?;
    Ok(Json(serde_json::to_value(result).map_err(|_| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            "historical response failed".into(),
        )
    })?))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RangeQuery {
    start_ms: i64,
    end_ms: i64,
    chain: Option<String>,
    resolution: Option<String>,
    limit: Option<usize>,
    offset: Option<usize>,
}

impl RangeQuery {
    fn range(&self, daily: bool) -> HistoryRange<'_> {
        HistoryRange {
            start_ms: self.start_ms,
            end_ms: self.end_ms,
            chain: self.chain.as_deref(),
            resolution: self
                .resolution
                .as_deref()
                .unwrap_or(if daily { "day" } else { "minute" }),
            limit: self.limit.unwrap_or(500),
            offset: self.offset.unwrap_or(0),
        }
    }
}

pub async fn network(
    State(store): State<Option<Arc<AnalyticsStore>>>,
    Path(metric): Path<String>,
    Query(q): Query<RangeQuery>,
) -> ApiResult {
    run(store, move |s| s.network(&metric, q.range(false))).await
}

pub async fn data_days(
    State(store): State<Option<Arc<AnalyticsStore>>>,
    Path(metric): Path<String>,
    Query(q): Query<RangeQuery>,
) -> ApiResult {
    run(store, move |s| s.data_days(&metric, q.range(true))).await
}

pub async fn manifest(State(store): State<Option<Arc<AnalyticsStore>>>) -> ApiResult {
    run(store, |s| s.manifest()).await
}

pub async fn status(State(store): State<Option<Arc<AnalyticsStore>>>) -> ApiResult {
    if store.is_none() {
        return Ok(Json(
            serde_json::json!({"status":"unavailable", "reason":"No compatible analytics snapshot is loaded"}),
        ));
    }
    run(store, |s| s.manifest().map(|m| serde_json::json!({
        "status":"ready", "format_version":m["format_version"], "valid_observation_rows":m["valid_observation_rows"]
    }))).await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct HistoryQuery {
    chain: Option<String>,
    limit: Option<usize>,
    offset: Option<usize>,
}

pub async fn transaction_history(
    State(store): State<Option<Arc<AnalyticsStore>>>,
    Path((hash, kind)): Path<(String, String)>,
    Query(q): Query<HistoryQuery>,
) -> ApiResult {
    let response = run(store, move |s| {
        s.transaction_history(
            &hash,
            q.chain.as_deref(),
            &kind,
            q.limit.unwrap_or(100),
            q.offset.unwrap_or(0),
        )
    })
    .await?;
    if response.0.is_null() {
        return Err((
            StatusCode::NOT_FOUND,
            "transaction not found in the published observations".into(),
        ));
    }
    Ok(response)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SessionRequest {
    start_ms: i64,
    end_ms: i64,
}

fn session_bounds(start: i64, end: i64) -> Result<(), (StatusCode, String)> {
    if start < 0
        || end <= start
        || start % 60_000 != 0
        || end % 60_000 != 0
        || end - start > 21_600_000
    {
        return Err((
            StatusCode::BAD_REQUEST,
            "session must use minute boundaries and span at most six hours".into(),
        ));
    }
    Ok(())
}

pub async fn session(
    State(store): State<Option<Arc<AnalyticsStore>>>,
    Json(q): Json<SessionRequest>,
) -> ApiResult {
    session_bounds(q.start_ms, q.end_ms)?;
    run(store, move |_| {
        Ok(serde_json::json!({
            "session_id":format!("{}:{}", q.start_ms, q.end_ms), "start_ms":q.start_ms,
            "end_ms":q.end_ms, "step_ms":60_000
        }))
    })
    .await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SnapshotQuery {
    session_id: String,
    at_ms: i64,
}

pub async fn snapshot(
    State(store): State<Option<Arc<AnalyticsStore>>>,
    Query(q): Query<SnapshotQuery>,
) -> ApiResult {
    let (start, end) = q
        .session_id
        .split_once(':')
        .and_then(|(a, b)| Some((a.parse::<i64>().ok()?, b.parse::<i64>().ok()?)))
        .ok_or((StatusCode::BAD_REQUEST, "invalid replay session".into()))?;
    session_bounds(start, end)?;
    if q.at_ms < start || q.at_ms >= end || q.at_ms % 60_000 != 0 {
        return Err((
            StatusCode::BAD_REQUEST,
            "snapshot must be a minute within the session".into(),
        ));
    }
    run(store, move |s| {
        let next = q.at_ms + 60_000;
        let (events, events_truncated) = s.replay_events(q.at_ms, next, None, None, 5000)?;
        let (blocks, blocks_truncated) = s.replay_blocks(q.at_ms, next, 5000)?;
        Ok(serde_json::json!({"at_ms":q.at_ms, "end_ms":next, "events":events,
            "events_truncated":events_truncated, "blocks":blocks, "blocks_truncated":blocks_truncated}))
    }).await
}
