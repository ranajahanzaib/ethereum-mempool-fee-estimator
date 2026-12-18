mod explorer;
mod historical;
mod runtime;

use analytics::{AnalyticsError, AnalyticsStore};
use axum::{
    Json, Router,
    extract::{Query, State},
    http::{HeaderValue, Method, StatusCode, header},
    middleware,
    response::IntoResponse,
    routing::{get, post},
};
use fee_engine::{FeeError, U256, dynamic_effective_priority_fee, legacy_effective_priority_fee};
use serde::{Deserialize, Serialize};
use std::{
    env,
    net::SocketAddr,
    sync::{Arc, atomic::Ordering},
};
use tower_http::{cors::CorsLayer, trace::TraceLayer};

#[derive(Serialize)]
struct Health {
    status: &'static str,
    model_status: &'static str,
    model_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct FeeRequest {
    tx_type: String,
    base_fee_wei: String,
    gas_price_wei: Option<String>,
    max_fee_wei: Option<String>,
    max_priority_fee_wei: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct BaseFeeRequest {
    parent_base_fee_wei: String,
    parent_gas_used: String,
    parent_gas_limit: String,
}

#[derive(Serialize)]
struct FeeResponse {
    eligible: bool,
    effective_priority_fee_wei: Option<String>,
    max_fee_wei: String,
    estimated_execution_cost_wei: Option<String>,
}

#[derive(Serialize)]
struct BaseFeeResponse {
    next_base_fee_wei: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ReplayRange {
    start_ms: i64,
    end_ms: i64,
    limit: Option<usize>,
    offset: Option<usize>,
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct PeriodPage {
    limit: Option<usize>,
    offset: Option<usize>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ReplayEventsRange {
    start_ms: i64,
    end_ms: i64,
    event: Option<String>,
    tx_type: Option<String>,
    limit: Option<usize>,
    offset: Option<usize>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PressureQuery {
    start_ms: i64,
    end_ms: i64,
    min_band: Option<i32>,
    max_band: Option<i32>,
    tx_type: Option<String>,
    source: Option<String>,
}

async fn pressure(
    State(store): State<Option<Arc<AnalyticsStore>>>,
    Query(query): Query<PressureQuery>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let store = store.ok_or_else(replay_unavailable)?;
    tokio::task::spawn_blocking(move || {
        store.pressure(
            query.start_ms,
            query.end_ms,
            query.min_band.unwrap_or(0),
            query.max_band.unwrap_or(9),
            query.tx_type.as_deref(),
            query.source.as_deref(),
        )
    })
    .await
    .map_err(|_| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            "pressure query failed".into(),
        )
    })?
    .map(|result| Json(serde_json::json!(result)))
    .map_err(replay_error)
}

async fn replay_periods(
    State(store): State<Option<Arc<AnalyticsStore>>>,
    Query(q): Query<PeriodPage>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let store = store.ok_or_else(replay_unavailable)?;
    let offset = q.offset.unwrap_or(0);
    let result = tokio::task::spawn_blocking(move || {
        store.replay_periods_page(q.limit.unwrap_or(500), offset)
    })
    .await
    .map_err(|_| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            "replay query failed".into(),
        )
    })?;
    result
        .map(|(rows, more)| {
            let next_offset = more.then_some(offset + rows.len());
            Json(serde_json::json!({"rows": rows, "next_offset": next_offset}))
        })
        .map_err(replay_error)
}

async fn replay_events(
    State(store): State<Option<Arc<AnalyticsStore>>>,
    Query(query): Query<ReplayEventsRange>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let store = store.ok_or_else(replay_unavailable)?;
    let offset = query.offset.unwrap_or(0);
    let result = tokio::task::spawn_blocking(move || {
        store.replay_events_page(
            query.start_ms,
            query.end_ms,
            query.event.as_deref(),
            query.tx_type.as_deref(),
            query.limit.unwrap_or(5000),
            query.offset.unwrap_or(0),
        )
    })
    .await
    .map_err(|_| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            "replay query failed".into(),
        )
    })?;
    result
        .map(|(rows, truncated)| {
            let next_offset = truncated.then_some(offset + rows.len());
            Json(serde_json::json!({"rows": rows, "truncated": truncated, "next_offset": next_offset}))
        })
        .map_err(replay_error)
}

async fn replay_blocks(
    State(store): State<Option<Arc<AnalyticsStore>>>,
    Query(query): Query<ReplayRange>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let store = store.ok_or_else(replay_unavailable)?;
    let offset = query.offset.unwrap_or(0);
    let result = tokio::task::spawn_blocking(move || {
        store.replay_blocks_page(
            query.start_ms,
            query.end_ms,
            query.limit.unwrap_or(5000),
            offset,
        )
    })
    .await
    .map_err(|_| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            "replay query failed".into(),
        )
    })?;
    result
        .map(|(rows, truncated)| {
            let next_offset = truncated.then_some(offset + rows.len());
            Json(serde_json::json!({"rows": rows, "truncated": truncated, "next_offset": next_offset}))
        })
        .map_err(replay_error)
}

fn replay_unavailable() -> (StatusCode, String) {
    (
        StatusCode::SERVICE_UNAVAILABLE,
        "historical analytics are unavailable; build the analytics store first".into(),
    )
}
fn replay_error(error: AnalyticsError) -> (StatusCode, String) {
    match error {
        AnalyticsError::InvalidQuery(message) => (StatusCode::BAD_REQUEST, message.into()),
        _ => (
            StatusCode::SERVICE_UNAVAILABLE,
            "historical analytics query is unavailable".into(),
        ),
    }
}

async fn health() -> Json<Health> {
    Json(Health {
        status: "ok",
        model_status: "unavailable",
        model_id: None,
    })
}

fn parse(value: &str, name: &str) -> Result<U256, (StatusCode, String)> {
    U256::from_str_radix(value, 10).map_err(|_| {
        (
            StatusCode::BAD_REQUEST,
            format!("{name} must be an unsigned integer wei value"),
        )
    })
}

async fn calculate_fees(
    Json(input): Json<FeeRequest>,
) -> Result<Json<FeeResponse>, (StatusCode, String)> {
    let base = parse(&input.base_fee_wei, "base_fee_wei")?;
    let (cap, eligible, effective) = match input.tx_type.as_str() {
        "legacy" => {
            let gas_price = parse(
                input.gas_price_wei.as_deref().ok_or((
                    StatusCode::BAD_REQUEST,
                    "gas_price_wei is required for legacy transactions".into(),
                ))?,
                "gas_price_wei",
            )?;
            let effective = legacy_effective_priority_fee(base, gas_price);
            (gas_price, effective.is_some(), effective)
        }
        "dynamic" | "blob" => {
            let cap = parse(
                input
                    .max_fee_wei
                    .as_deref()
                    .ok_or((StatusCode::BAD_REQUEST, "max_fee_wei is required".into()))?,
                "max_fee_wei",
            )?;
            let tip = parse(
                input.max_priority_fee_wei.as_deref().ok_or((
                    StatusCode::BAD_REQUEST,
                    "max_priority_fee_wei is required".into(),
                ))?,
                "max_priority_fee_wei",
            )?;
            let effective =
                dynamic_effective_priority_fee(base, cap, tip).map_err(|error| match error {
                    FeeError::PriorityFeeExceedsMaxFee => (
                        StatusCode::BAD_REQUEST,
                        "max_priority_fee_wei cannot exceed max_fee_wei".into(),
                    ),
                    _ => (
                        StatusCode::INTERNAL_SERVER_ERROR,
                        "fee calculation failed".into(),
                    ),
                })?;
            (cap, effective.is_some(), effective)
        }
        _ => {
            return Err((
                StatusCode::BAD_REQUEST,
                "tx_type must be legacy, dynamic, or blob".into(),
            ));
        }
    };
    Ok(Json(FeeResponse {
        eligible,
        effective_priority_fee_wei: effective.map(|v| v.to_string()),
        max_fee_wei: cap.to_string(),
        estimated_execution_cost_wei: None,
    }))
}

async fn calculate_next_base_fee(
    Json(input): Json<BaseFeeRequest>,
) -> Result<Json<BaseFeeResponse>, (StatusCode, String)> {
    let base_fee = parse(&input.parent_base_fee_wei, "parent_base_fee_wei")?;
    let gas_used = parse(&input.parent_gas_used, "parent_gas_used")?;
    let gas_limit = parse(&input.parent_gas_limit, "parent_gas_limit")?;
    let next = fee_engine::next_base_fee(base_fee, gas_used, gas_limit).map_err(|error| {
        let message = match error {
            FeeError::InvalidGasLimit => "parent_gas_limit must be at least 5000",
            FeeError::GasUsedExceedsGasLimit => "parent_gas_used cannot exceed parent_gas_limit",
            FeeError::ArithmeticOverflow => "base fee calculation exceeds uint256 bounds",
            _ => "invalid fee parameters",
        };
        (StatusCode::BAD_REQUEST, message.to_string())
    })?;
    Ok(Json(BaseFeeResponse {
        next_base_fee_wei: next.to_string(),
    }))
}

async fn prediction() -> (StatusCode, Json<serde_json::Value>) {
    (
        StatusCode::SERVICE_UNAVAILABLE,
        Json(
            serde_json::json!({"error":"No validated model is registered","status":"unavailable","detail":"Train and register a model using temporally valid, outcome-ascertained data before requesting probabilities."}),
        ),
    )
}

async fn ready(State(runtime): State<Arc<runtime::Runtime>>) -> impl IntoResponse {
    if runtime.ready.load(Ordering::Acquire) {
        (StatusCode::OK, "ready")
    } else {
        (StatusCode::SERVICE_UNAVAILABLE, "shutting down")
    }
}

async fn metrics(State(runtime): State<Arc<runtime::Runtime>>) -> impl IntoResponse {
    (
        [(
            header::CONTENT_TYPE,
            "text/plain; version=0.0.4; charset=utf-8",
        )],
        runtime.metrics(),
    )
}

async fn openapi() -> impl IntoResponse {
    (
        [(header::CONTENT_TYPE, "application/json")],
        include_str!("openapi.json"),
    )
}

fn build_app(
    runtime: Arc<runtime::Runtime>,
    analytics: Option<Arc<AnalyticsStore>>,
    origin: HeaderValue,
) -> Router {
    let cors = CorsLayer::new()
        .allow_origin(origin)
        .allow_methods([Method::GET, Method::POST])
        .allow_headers([header::CONTENT_TYPE]);
    let api = Router::new()
        .route("/api/v1/fees/calculate", post(calculate_fees))
        .route("/api/v1/fees/next-base-fee", post(calculate_next_base_fee))
        .route("/api/v1/predictions", post(prediction))
        .route("/v1/fees/calculate", post(calculate_fees))
        .route("/v1/fees/next-base-fee", post(calculate_next_base_fee))
        .route("/v1/predictions", post(prediction))
        .layer(middleware::from_fn_with_state(
            runtime.clone(),
            runtime::protect,
        ));
    let operations = Router::new()
        .route("/health", get(health))
        .route("/ready", get(ready))
        .route("/metrics", get(metrics))
        .route("/openapi.json", get(openapi))
        .route("/api/v1/health", get(health))
        .route("/api/v1/ready", get(ready))
        .route("/api/v1/metrics", get(metrics))
        .route("/api/v1/openapi.json", get(openapi))
        .with_state(runtime.clone());
    let replay = Router::new()
        .route("/api/v1/transactions", get(explorer::search))
        .route("/api/v1/transactions/{hash}", get(explorer::detail))
        .route(
            "/api/v1/transactions/{hash}/{kind}",
            get(historical::transaction_history),
        )
        .route("/api/v1/network/pressure", get(pressure))
        .route("/api/v1/network/{metric}", get(historical::network))
        .route("/api/v1/data/manifest", get(historical::manifest))
        .route("/api/v1/data/status", get(historical::status))
        .route("/api/v1/data/{metric}", get(historical::data_days))
        .route("/api/v1/replay/periods", get(replay_periods))
        .route("/api/v1/replay/session", post(historical::session))
        .route("/api/v1/replay/snapshot", get(historical::snapshot))
        .route("/api/v1/replay/events", get(replay_events))
        .route("/api/v1/replay/blocks", get(replay_blocks))
        .layer(middleware::from_fn_with_state(
            runtime.clone(),
            runtime::protect,
        ))
        .with_state(analytics);
    api.merge(operations)
        .merge(replay)
        .layer(cors)
        .layer(TraceLayer::new_for_http())
}

#[tokio::main]
async fn main() {
    let allowed_origin =
        env::var("API_CORS_ORIGIN").unwrap_or_else(|_| "http://localhost:3000".into());
    let origin =
        HeaderValue::from_str(&allowed_origin).expect("API_CORS_ORIGIN must be a valid origin");
    let config = runtime::Config::from_env().expect("invalid API configuration");
    let runtime = Arc::new(runtime::Runtime::new(config));
    let analytics = env::var_os("BLOCKSIGNAL_ANALYTICS_DB").and_then(|path| {
        let path = std::path::PathBuf::from(path);
        if !path.is_file() {
            return None;
        }
        match AnalyticsStore::open(path, 8) {
            Ok(store) => Some(Arc::new(store)),
            Err(error) => {
                eprintln!("Unable to open analytics store: {error}");
                None
            }
        }
    });
    let app = build_app(runtime.clone(), analytics, origin);
    let address: SocketAddr = env::var("API_BIND")
        .unwrap_or_else(|_| "127.0.0.1:8080".into())
        .parse()
        .expect("API_BIND must be host:port");
    let listener = tokio::net::TcpListener::bind(address)
        .await
        .expect("bind API listener");
    axum::serve(listener, app)
        .with_graceful_shutdown(runtime::shutdown_signal(runtime))
        .await
        .expect("serve API");
}

#[cfg(test)]
mod tests {
    use super::*;

    use axum::body::{Body, to_bytes};
    use tower::ServiceExt;

    fn test_app() -> (Router, Arc<runtime::Runtime>) {
        let runtime = Arc::new(runtime::Runtime::new(runtime::Config::default()));
        (
            build_app(
                runtime.clone(),
                None,
                HeaderValue::from_static("http://localhost:3000"),
            ),
            runtime,
        )
    }

    fn request(method: &str, path: &str, body: &str) -> axum::http::Request<Body> {
        axum::http::Request::builder()
            .method(method)
            .uri(path)
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(body.to_owned()))
            .unwrap()
    }

    #[tokio::test]
    async fn versioned_routes_and_legacy_aliases_cache_successes() {
        let (app, runtime) = test_app();
        let body = r#"{"tx_type":"dynamic","base_fee_wei":"100","max_fee_wei":"105","max_priority_fee_wei":"10"}"#;
        for path in [
            "/api/v1/fees/calculate",
            "/api/v1/fees/calculate",
            "/v1/fees/calculate",
        ] {
            let response = app
                .clone()
                .oneshot(request("POST", path, body))
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::OK);
            let bytes = to_bytes(response.into_body(), 1024).await.unwrap();
            let value: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
            assert_eq!(value["effective_priority_fee_wei"], "5");
        }
        let bad = r#"{"tx_type":"dynamic","base_fee_wei":"bad"}"#;
        for _ in 0..2 {
            let response = app
                .clone()
                .oneshot(request("POST", "/api/v1/fees/calculate", bad))
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::BAD_REQUEST);
        }
        let metrics = runtime.metrics();
        assert!(metrics.contains("blocksignal_api_cache_hits_total 1"));
        assert!(metrics.contains("blocksignal_api_cache_misses_total 4"));
    }

    #[tokio::test]
    async fn operations_and_spec_reflect_runtime_state() {
        let (app, runtime) = test_app();
        for path in ["/health", "/ready", "/metrics", "/api/v1/openapi.json"] {
            let response = app.clone().oneshot(request("GET", path, "")).await.unwrap();
            assert_eq!(response.status(), StatusCode::OK);
            if path.ends_with("openapi.json") {
                let bytes = to_bytes(response.into_body(), 64 * 1024).await.unwrap();
                let spec: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
                assert_eq!(spec["openapi"], "3.1.0");
                assert!(spec["paths"]["/api/v1/fees/calculate"]["post"].is_object());
            }
        }
        runtime.ready.store(false, Ordering::Release);
        assert_eq!(
            app.clone()
                .oneshot(request("GET", "/ready", ""))
                .await
                .unwrap()
                .status(),
            StatusCode::SERVICE_UNAVAILABLE
        );
        assert_eq!(
            app.oneshot(request("POST", "/api/v1/predictions", ""))
                .await
                .unwrap()
                .status(),
            StatusCode::SERVICE_UNAVAILABLE
        );
    }

    #[tokio::test]
    async fn replay_routes_report_missing_analytics() {
        let (app, _) = test_app();
        let periods = app
            .clone()
            .oneshot(request("GET", "/api/v1/replay/periods", ""))
            .await
            .unwrap();
        assert_eq!(periods.status(), StatusCode::SERVICE_UNAVAILABLE);
    }

    #[tokio::test]
    async fn historical_routes_report_unavailable_store() {
        let (app, _) = test_app();
        for path in [
            "/api/v1/network/overview?start_ms=0&end_ms=60000",
            "/api/v1/data/coverage?start_ms=0&end_ms=86400000",
            "/api/v1/data/manifest",
            "/api/v1/replay/snapshot?session_id=0%3A60000&at_ms=0",
        ] {
            assert_eq!(
                app.clone()
                    .oneshot(request("GET", path, ""))
                    .await
                    .unwrap()
                    .status(),
                StatusCode::SERVICE_UNAVAILABLE
            );
        }
        let status = app
            .clone()
            .oneshot(request("GET", "/api/v1/data/status", ""))
            .await
            .unwrap();
        assert_eq!(status.status(), StatusCode::OK);
        let invalid = app
            .oneshot(request(
                "POST",
                "/api/v1/replay/session",
                r#"{"start_ms":1,"end_ms":60000}"#,
            ))
            .await
            .unwrap();
        assert_eq!(invalid.status(), StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn request_size_and_prediction_unavailability_are_reported() {
        let (app, _) = test_app();
        let response = app
            .clone()
            .oneshot(request(
                "POST",
                "/api/v1/fees/calculate",
                &"x".repeat(16 * 1024 + 1),
            ))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::PAYLOAD_TOO_LARGE);
        let response = app
            .oneshot(request("POST", "/api/v1/predictions", ""))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
        let body = to_bytes(response.into_body(), 1024).await.unwrap();
        assert_eq!(
            serde_json::from_slice::<serde_json::Value>(&body).unwrap()["status"],
            "unavailable"
        );
    }

    #[tokio::test]
    async fn dynamic_fee_tip_respects_remaining_cap() {
        let request = FeeRequest {
            tx_type: "dynamic".into(),
            base_fee_wei: "100".into(),
            gas_price_wei: None,
            max_fee_wei: Some("105".into()),
            max_priority_fee_wei: Some("20".into()),
        };
        let Json(result) = calculate_fees(Json(request)).await.unwrap();
        assert!(result.eligible);
        assert_eq!(result.effective_priority_fee_wei.as_deref(), Some("5"));
    }

    #[tokio::test]
    async fn dynamic_fee_is_ineligible_below_base_fee() {
        let request = FeeRequest {
            tx_type: "dynamic".into(),
            base_fee_wei: "101".into(),
            gas_price_wei: None,
            max_fee_wei: Some("100".into()),
            max_priority_fee_wei: Some("2".into()),
        };
        let Json(result) = calculate_fees(Json(request)).await.unwrap();
        assert!(!result.eligible);
        assert_eq!(result.effective_priority_fee_wei, None);
    }

    #[tokio::test]
    async fn legacy_fee_uses_gas_price_minus_base_fee() {
        let request = FeeRequest {
            tx_type: "legacy".into(),
            base_fee_wei: "100".into(),
            gas_price_wei: Some("125".into()),
            max_fee_wei: None,
            max_priority_fee_wei: None,
        };
        let Json(result) = calculate_fees(Json(request)).await.unwrap();
        assert_eq!(result.effective_priority_fee_wei.as_deref(), Some("25"));
    }

    #[tokio::test]
    async fn fee_inputs_support_full_ethereum_uint256_values() {
        let request = FeeRequest {
            tx_type: "dynamic".into(),
            base_fee_wei: "1".into(),
            gas_price_wei: None,
            max_fee_wei: Some(
                "115792089237316195423570985008687907853269984665640564039457584007913129639935"
                    .into(),
            ),
            max_priority_fee_wei: Some("2".into()),
        };
        let Json(result) = calculate_fees(Json(request)).await.unwrap();
        assert_eq!(result.effective_priority_fee_wei.as_deref(), Some("2"));
    }

    #[tokio::test]
    async fn next_base_fee_route_returns_exact_protocol_result() {
        let input = BaseFeeRequest {
            parent_base_fee_wei: "1000".into(),
            parent_gas_used: "20000".into(),
            parent_gas_limit: "20000".into(),
        };
        let Json(result) = calculate_next_base_fee(Json(input)).await.unwrap();
        assert_eq!(result.next_base_fee_wei, "1125");
    }
}
