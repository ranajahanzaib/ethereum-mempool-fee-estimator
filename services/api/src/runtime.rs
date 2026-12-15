use axum::{
    body::{Body, Bytes, to_bytes},
    extract::{Request, State},
    http::{HeaderMap, Method, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
};
use std::{
    collections::HashMap,
    env,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    time::{Duration, Instant},
};
use tokio::sync::Semaphore;

const MAX_REQUEST_BYTES: usize = 16 * 1024;
const MAX_CACHED_RESPONSE_BYTES: usize = 64 * 1024;

#[derive(Clone, Debug)]
pub struct Config {
    pub request_timeout: Duration,
    pub max_concurrency: usize,
    pub rate_per_second: u32,
    pub rate_burst: u32,
    pub cache_ttl: Duration,
    pub cache_capacity: usize,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            request_timeout: Duration::from_secs(5),
            max_concurrency: 64,
            rate_per_second: 100,
            rate_burst: 200,
            cache_ttl: Duration::from_secs(30),
            cache_capacity: 1024,
        }
    }
}

impl Config {
    pub fn from_env() -> Result<Self, String> {
        fn setting<T: std::str::FromStr>(name: &str, default: T) -> Result<T, String> {
            match env::var(name) {
                Ok(value) => value.parse().map_err(|_| format!("invalid {name}")),
                Err(env::VarError::NotPresent) => Ok(default),
                Err(_) => Err(format!("invalid {name}")),
            }
        }
        let defaults = Self::default();
        let timeout: u64 = setting(
            "API_REQUEST_TIMEOUT_MS",
            defaults.request_timeout.as_millis() as u64,
        )?;
        let ttl: u64 = setting("API_CACHE_TTL_MS", defaults.cache_ttl.as_millis() as u64)?;
        let config = Self {
            request_timeout: Duration::from_millis(timeout),
            max_concurrency: setting("API_MAX_CONCURRENCY", defaults.max_concurrency)?,
            rate_per_second: setting("API_RATE_PER_SECOND", defaults.rate_per_second)?,
            rate_burst: setting("API_RATE_BURST", defaults.rate_burst)?,
            cache_ttl: Duration::from_millis(ttl),
            cache_capacity: setting("API_CACHE_CAPACITY", defaults.cache_capacity)?,
        };
        if timeout == 0
            || ttl == 0
            || config.max_concurrency == 0
            || config.rate_per_second == 0
            || config.rate_burst == 0
            || config.cache_capacity == 0
            || config.max_concurrency > Semaphore::MAX_PERMITS
        {
            return Err(
                "API runtime limits must be positive and concurrency must fit the semaphore".into(),
            );
        }
        Ok(config)
    }
}

#[derive(Default)]
struct Metrics {
    requests: AtomicU64,
    errors: AtomicU64,
    rate_limited: AtomicU64,
    overloaded: AtomicU64,
    timed_out: AtomicU64,
    cache_hits: AtomicU64,
    cache_misses: AtomicU64,
}

struct Bucket {
    tokens: f64,
    updated: Instant,
}

#[derive(Hash, PartialEq, Eq)]
struct CacheKey {
    path: String,
    content_type: Option<String>,
    body: Bytes,
}

struct Entry {
    created: Instant,
    headers: HeaderMap,
    body: Bytes,
}

pub struct Runtime {
    config: Config,
    permits: Arc<Semaphore>,
    bucket: Mutex<Bucket>,
    cache: Mutex<HashMap<CacheKey, Entry>>,
    metrics: Metrics,
    pub ready: AtomicBool,
}

impl Runtime {
    pub fn new(config: Config) -> Self {
        Self {
            permits: Arc::new(Semaphore::new(config.max_concurrency)),
            bucket: Mutex::new(Bucket {
                tokens: f64::from(config.rate_burst),
                updated: Instant::now(),
            }),
            cache: Mutex::new(HashMap::new()),
            metrics: Metrics::default(),
            ready: AtomicBool::new(true),
            config,
        }
    }

    fn allow_request(&self) -> bool {
        let mut bucket = self.bucket.lock().unwrap_or_else(|e| e.into_inner());
        let now = Instant::now();
        bucket.tokens = (bucket.tokens
            + now.duration_since(bucket.updated).as_secs_f64()
                * f64::from(self.config.rate_per_second))
        .min(f64::from(self.config.rate_burst));
        bucket.updated = now;
        if bucket.tokens < 1.0 {
            return false;
        }
        bucket.tokens -= 1.0;
        true
    }

    fn cached(&self, key: &CacheKey) -> Option<Response> {
        let mut cache = self.cache.lock().unwrap_or_else(|e| e.into_inner());
        let entry = cache.get(key)?;
        if entry.created.elapsed() >= self.config.cache_ttl {
            cache.remove(key);
            return None;
        }
        let mut response = Body::from(entry.body.clone()).into_response();
        *response.headers_mut() = entry.headers.clone();
        Some(response)
    }

    fn store(&self, key: CacheKey, headers: HeaderMap, body: Bytes) {
        let mut cache = self.cache.lock().unwrap_or_else(|e| e.into_inner());
        if cache.len() >= self.config.cache_capacity && !cache.contains_key(&key) {
            let oldest = cache
                .iter()
                .min_by_key(|(_, value)| value.created)
                .map(|(key, _)| CacheKey {
                    path: key.path.clone(),
                    content_type: key.content_type.clone(),
                    body: key.body.clone(),
                });
            if let Some(oldest) = oldest {
                cache.remove(&oldest);
            }
        }
        cache.insert(
            key,
            Entry {
                created: Instant::now(),
                headers,
                body,
            },
        );
    }

    pub fn metrics(&self) -> String {
        let m = &self.metrics;
        let count = |value: &AtomicU64| value.load(Ordering::Relaxed);
        format!(
            "# TYPE blocksignal_api_requests_total counter\nblocksignal_api_requests_total {}\n\
             # TYPE blocksignal_api_errors_total counter\nblocksignal_api_errors_total {}\n\
             # TYPE blocksignal_api_rate_limited_total counter\nblocksignal_api_rate_limited_total {}\n\
             # TYPE blocksignal_api_overloaded_total counter\nblocksignal_api_overloaded_total {}\n\
             # TYPE blocksignal_api_timeouts_total counter\nblocksignal_api_timeouts_total {}\n\
             # TYPE blocksignal_api_cache_hits_total counter\nblocksignal_api_cache_hits_total {}\n\
             # TYPE blocksignal_api_cache_misses_total counter\nblocksignal_api_cache_misses_total {}\n\
             # TYPE blocksignal_api_in_flight gauge\nblocksignal_api_in_flight {}\n",
            count(&m.requests),
            count(&m.errors),
            count(&m.rate_limited),
            count(&m.overloaded),
            count(&m.timed_out),
            count(&m.cache_hits),
            count(&m.cache_misses),
            self.config.max_concurrency - self.permits.available_permits(),
        )
    }
}

async fn dispatch(runtime: &Runtime, request: Request, next: Next) -> Response {
    let path = request.uri().path();
    let cacheable = request.method() == Method::POST
        && matches!(
            path,
            "/api/v1/fees/calculate"
                | "/api/v1/fees/next-base-fee"
                | "/v1/fees/calculate"
                | "/v1/fees/next-base-fee"
        );
    if !cacheable {
        return next.run(request).await;
    }
    let (parts, body) = request.into_parts();
    let body = match to_bytes(body, MAX_REQUEST_BYTES).await {
        Ok(body) => body,
        Err(_) => return (StatusCode::PAYLOAD_TOO_LARGE, "request body too large").into_response(),
    };
    let key = CacheKey {
        path: parts
            .uri
            .path_and_query()
            .map_or("", |v| v.as_str())
            .to_owned(),
        content_type: parts
            .headers
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .map(str::to_owned),
        body: body.clone(),
    };
    if let Some(response) = runtime.cached(&key) {
        runtime.metrics.cache_hits.fetch_add(1, Ordering::Relaxed);
        return response;
    }
    runtime.metrics.cache_misses.fetch_add(1, Ordering::Relaxed);
    let response = next.run(Request::from_parts(parts, Body::from(body))).await;
    if !response.status().is_success() {
        return response;
    }
    let (parts, body) = response.into_parts();
    let body = match to_bytes(body, MAX_CACHED_RESPONSE_BYTES).await {
        Ok(body) => body,
        Err(_) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                "response buffering failed",
            )
                .into_response();
        }
    };
    runtime.store(key, parts.headers.clone(), body.clone());
    Response::from_parts(parts, Body::from(body))
}

pub async fn protect(
    State(runtime): State<Arc<Runtime>>,
    request: Request,
    next: Next,
) -> Response {
    runtime.metrics.requests.fetch_add(1, Ordering::Relaxed);
    let response = if !runtime.ready.load(Ordering::Acquire) {
        (StatusCode::SERVICE_UNAVAILABLE, "shutting down").into_response()
    } else if !runtime.allow_request() {
        runtime.metrics.rate_limited.fetch_add(1, Ordering::Relaxed);
        (StatusCode::TOO_MANY_REQUESTS, "rate limit exceeded").into_response()
    } else if let Ok(_permit) = runtime.permits.clone().try_acquire_owned() {
        match tokio::time::timeout(
            runtime.config.request_timeout,
            dispatch(&runtime, request, next),
        )
        .await
        {
            Ok(response) => response,
            Err(_) => {
                runtime.metrics.timed_out.fetch_add(1, Ordering::Relaxed);
                (StatusCode::GATEWAY_TIMEOUT, "request timed out").into_response()
            }
        }
    } else {
        runtime.metrics.overloaded.fetch_add(1, Ordering::Relaxed);
        (StatusCode::SERVICE_UNAVAILABLE, "concurrency limit reached").into_response()
    };
    if response.status().is_client_error() || response.status().is_server_error() {
        runtime.metrics.errors.fetch_add(1, Ordering::Relaxed);
    }
    response
}

pub async fn shutdown_signal(runtime: Arc<Runtime>) {
    let ctrl_c = async {
        tokio::signal::ctrl_c()
            .await
            .expect("install Ctrl-C handler")
    };
    #[cfg(unix)]
    let terminate = async {
        tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
            .expect("install SIGTERM handler")
            .recv()
            .await;
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();
    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }
    runtime.ready.store(false, Ordering::Release);
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{Router, middleware, routing::get};
    use tower::ServiceExt;

    fn test_router(runtime: Arc<Runtime>) -> Router {
        Router::new()
            .route(
                "/slow",
                get(|| async {
                    tokio::time::sleep(Duration::from_secs(1)).await;
                    "done"
                }),
            )
            .layer(middleware::from_fn_with_state(runtime, protect))
    }

    fn request(path: &str) -> Request {
        Request::builder().uri(path).body(Body::empty()).unwrap()
    }

    #[tokio::test]
    async fn timeout_and_concurrency_are_enforced() {
        let runtime = Arc::new(Runtime::new(Config {
            request_timeout: Duration::from_millis(10),
            max_concurrency: 1,
            ..Config::default()
        }));
        let app = test_router(runtime.clone());
        let permit = runtime.permits.clone().acquire_owned().await.unwrap();
        assert_eq!(
            app.clone()
                .oneshot(request("/slow"))
                .await
                .unwrap()
                .status(),
            StatusCode::SERVICE_UNAVAILABLE
        );
        drop(permit);
        assert_eq!(
            app.oneshot(request("/slow")).await.unwrap().status(),
            StatusCode::GATEWAY_TIMEOUT
        );
        let metrics = runtime.metrics();
        assert!(metrics.contains("blocksignal_api_overloaded_total 1"));
        assert!(metrics.contains("blocksignal_api_timeouts_total 1"));
        assert!(metrics.contains("blocksignal_api_in_flight 0"));
    }

    #[tokio::test]
    async fn rate_limit_and_shutdown_reject_requests() {
        let runtime = Arc::new(Runtime::new(Config {
            max_concurrency: 1,
            rate_per_second: 1,
            rate_burst: 1,
            ..Config::default()
        }));
        let app = test_router(runtime.clone());
        let permit = runtime.permits.clone().acquire_owned().await.unwrap();
        assert_eq!(
            app.clone()
                .oneshot(request("/slow"))
                .await
                .unwrap()
                .status(),
            StatusCode::SERVICE_UNAVAILABLE
        );
        drop(permit);
        assert_eq!(
            app.clone()
                .oneshot(request("/slow"))
                .await
                .unwrap()
                .status(),
            StatusCode::TOO_MANY_REQUESTS
        );
        runtime.ready.store(false, Ordering::Release);
        assert_eq!(
            app.oneshot(request("/slow")).await.unwrap().status(),
            StatusCode::SERVICE_UNAVAILABLE
        );
        assert!(
            runtime
                .metrics()
                .contains("blocksignal_api_rate_limited_total 1")
        );
    }

    #[test]
    fn cache_expires_and_evicts_old_entries() {
        let runtime = Runtime::new(Config {
            cache_capacity: 1,
            cache_ttl: Duration::from_secs(30),
            ..Config::default()
        });
        let key = |path: &str| CacheKey {
            path: path.into(),
            content_type: None,
            body: Bytes::new(),
        };
        runtime.store(key("/a"), HeaderMap::new(), Bytes::from_static(b"a"));
        assert!(runtime.cached(&key("/a")).is_some());
        runtime.store(key("/b"), HeaderMap::new(), Bytes::from_static(b"b"));
        assert!(runtime.cached(&key("/a")).is_none());
        runtime
            .cache
            .lock()
            .unwrap()
            .get_mut(&key("/b"))
            .unwrap()
            .created = Instant::now() - Duration::from_secs(31);
        assert!(runtime.cached(&key("/b")).is_none());
    }
}
