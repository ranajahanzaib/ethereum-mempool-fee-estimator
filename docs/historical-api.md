# Historical analytics API

Build the analytical snapshot with `blocksignal build-duckdb` and set
`BLOCKSIGNAL_ANALYTICS_DB` to its `analytics.duckdb` file. Format 5 adds
snapshot metadata and chain-aware pressure aggregates. Rebuild older snapshots
with `--replace` before starting the API.

## Network

GET `/api/v1/network/{metric}` supports `overview`, `congestion`,
`fee-distribution`, `arrival-rate`, `inclusion-times` and `sources`.
Supply `start_ms` and `end_ms` as UTC millisecond minute boundaries.
The end is exclusive and the range is limited to 31 days. Optional `chain`
filters a chain, and `resolution` is `minute`, `hour` or `day`.
`limit` is 1 to 1,000 and `offset` defaults to zero. Continue with
`next_offset` until it is null.

Overview and arrival rate return observed record counts, rates and the share
with reported inclusion metadata. Congestion returns arrival and inclusion
flows with gas limit sums and known gas counts. These describe the archive and
do not measure global backlog or network utilization. Fee distribution uses
logarithmic bands of recorded priority fee caps in wei. Sources retain the
published source value, which can contain multiple observers. Inclusion times
use distinct indexed observations with reported blocks, excluding negative
delays from quantiles and counting them separately.

## Transactions

GET `/api/v1/transactions` searches the index. GET
`/api/v1/transactions/{hash}` returns the detail view. GET
`/api/v1/transactions/{hash}/lifecycle` and
`/api/v1/transactions/{hash}/replacements` return paginated observations
and same nonce candidates respectively. Supply `chain` when a hash occurs
on multiple chains. History accepts `limit` from 1 to 1,000 and `offset`.
A shared nonce identifies candidates and does not establish a replacement.

## Replay

GET `/api/v1/replay/periods` lists available dates. POST
`/api/v1/replay/session` accepts JSON with `start_ms` and `end_ms` on
minute boundaries, spanning at most six hours. The response contains a
stateless `session_id`. GET `/api/v1/replay/snapshot` accepts that ID
and a minute aligned `at_ms` within the session. It returns the minute's
observed events and reported blocks with truncation flags. GET
`/api/v1/replay/events` accepts a six hour range, event and type filters,
a limit of up to 5,000 and an offset. Follow `next_offset` when present.
GET `/api/v1/replay/blocks` provides bounded block navigation.

## Data

GET `/api/v1/data/coverage` and `/api/v1/data/quality` accept UTC day
boundaries, up to 366 days, optional chain and pagination. Coverage reports
normalized record counts and outcomes. Quality reports timing ambiguity and
nonnegative delay statistics. GET `/api/v1/data/manifest` returns the
snapshot build metadata and source partition inventory. GET
`/api/v1/data/status` reports whether a compatible snapshot is loaded.

Invalid bounds and filters return 400, missing transaction hashes return 404,
and unavailable analytics queries return 503. Data status reports
`unavailable` when no snapshot is loaded.
