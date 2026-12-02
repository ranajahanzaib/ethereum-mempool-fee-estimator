# API

Start with `cd services/api && cargo run`. Configure `API_BIND` and `API_CORS_ORIGIN`. CORS defaults to `http://localhost:3000` and is restricted to one configured origin.

`GET /health` returns the API status and model status. `POST /v1/fees/calculate` expects `tx_type`, `base_fee_wei`, and the fee fields required by its type; wei values are decimal strings. Unknown JSON properties are rejected. `POST /v1/predictions` currently returns HTTP 503 because no validated model is registered.

`POST /v1/fees/next-base-fee` expects `parent_base_fee_wei`, `parent_gas_used`, and `parent_gas_limit`, all decimal strings. It returns the exact protocol-determined base fee for the child block. Future base fees are not forecast by this endpoint.
