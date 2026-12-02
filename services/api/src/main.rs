use axum::{
    Json, Router,
    http::{HeaderValue, Method, StatusCode, header},
    routing::{get, post},
};
use fee_engine::{FeeError, U256, dynamic_effective_priority_fee, legacy_effective_priority_fee};
use serde::{Deserialize, Serialize};
use std::{env, net::SocketAddr};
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
            FeeError::PriorityFeeExceedsMaxFee => "invalid fee parameters",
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

#[tokio::main]
async fn main() {
    let allowed_origin =
        env::var("API_CORS_ORIGIN").unwrap_or_else(|_| "http://localhost:3000".into());
    let origin =
        HeaderValue::from_str(&allowed_origin).expect("API_CORS_ORIGIN must be a valid origin");
    let cors = CorsLayer::new()
        .allow_origin(origin)
        .allow_methods([Method::GET, Method::POST])
        .allow_headers([header::CONTENT_TYPE]);
    let app = Router::new()
        .route("/health", get(health))
        .route("/v1/fees/calculate", post(calculate_fees))
        .route("/v1/fees/next-base-fee", post(calculate_next_base_fee))
        .route("/v1/predictions", post(prediction))
        .layer(cors)
        .layer(TraceLayer::new_for_http());
    let address: SocketAddr = env::var("API_BIND")
        .unwrap_or_else(|_| "127.0.0.1:8080".into())
        .parse()
        .expect("API_BIND must be host:port");
    let listener = tokio::net::TcpListener::bind(address)
        .await
        .expect("bind API listener");
    axum::serve(listener, app).await.expect("serve API");
}

#[cfg(test)]
mod tests {
    use super::*;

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
