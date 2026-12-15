# API

Start with `cd services/api && cargo run`. Set `API_BIND` to the listen
address and `API_CORS_ORIGIN` to the allowed browser origin. Defaults are
`127.0.0.1:8080` and `http://localhost:3000`.

## Routes

The OpenAPI 3.1 document is available at `GET /openapi.json` and
`GET /api/v1/openapi.json`.

- `POST /api/v1/fees/calculate` accepts `tx_type`, `base_fee_wei` and the
  fee fields required by the transaction type. Wei values are decimal strings.
  Blob transactions use the execution fee calculation here.
- `POST /api/v1/fees/next-base-fee` accepts `parent_base_fee_wei`,
  `parent_gas_used` and `parent_gas_limit` as decimal strings.
- `POST /api/v1/predictions` returns 503 until a validated model is registered.
- `GET /health` reports service and model status.
- `GET /ready` returns 503 during shutdown. The fee service can be ready while
  the prediction model is unavailable.
- `GET /metrics` exposes Prometheus counters and an in-flight gauge.

Operational routes also have `/api/v1` aliases. The previous `/v1` calculation
and prediction routes remain available for existing clients.

## Request controls

Calculation and prediction requests share a process-wide token bucket and
concurrency limit. Operational routes remain available during overload.
Requests over the rate limit return 429, exhausted concurrency returns 503,
and timed-out requests return 504. Calculation request bodies are limited to
16 KiB. Successful calculation responses are cached by path, content type and
request body. Errors and prediction responses are not cached.

| Environment variable | Default | Meaning |
| --- | --- | --- |
| `API_REQUEST_TIMEOUT_MS` | 5000 | Request processing timeout |
| `API_MAX_CONCURRENCY` | 64 | Maximum in-flight protected requests |
| `API_RATE_PER_SECOND` | 100 | Token refill rate |
| `API_RATE_BURST` | 200 | Token bucket capacity |
| `API_CACHE_TTL_MS` | 30000 | Successful response lifetime |
| `API_CACHE_CAPACITY` | 1024 | Maximum cached entries |

All limits must be positive. Ctrl-C and SIGTERM initiate graceful shutdown,
mark the service unready and stop accepting new requests while in-flight
requests drain. Metrics count protected requests, errors, rate rejections,
overload rejections, timeouts and cache hits and misses.
