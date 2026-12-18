# Analytical storage

Build indexed DuckDB summaries from normalized Parquet with
`blocksignal build-duckdb --data-dir datasets` or `make build-duckdb`.
The default output is `datasets/analytics`. Use `--output PATH` to choose a
location and `--replace` to rebuild an existing recognized store. The build
stages its output before publishing it. A failed build leaves the previous
store intact.

The store contains `analytics.duckdb`, a build manifest, and Parquet exports
under `parquet/resolution=<resolution>/observation_date=<date>/`. Each
resolution has an indexed DuckDB table named `summary_<resolution>`.
Supported resolutions are second, minute, hour, day and block. The build uses
temporary disk space to partition the projected input by UTC date and block
hash. Set `--threads` and `--memory-limit` to adjust resource use. The defaults
are four threads and 4 GB of DuckDB memory. Allow additional disk space for
the temporary input partitions and final exports.

## Querying

```bash
blocksignal query-analytics --resolution minute --start 1780531200000 --end 1780534800000 --chain-id 1
blocksignal query-analytics --resolution block --start 25240302 --end 25240362
blocksignal benchmark-analytics --resolution second --start 1780531200000 --end 1780531260000 --iterations 50
```

Time ranges use UTC Unix milliseconds and select bucket starts in
`[start, end)`. Block ranges use block numbers. Queries accept up to 10,000
bucket units and return at most `--limit` rows, with a `truncated` flag when
more rows match. The default limit is 1,000. A separate read-only
`AnalyticsStore` connection can be opened for each worker.

Counts describe normalized rows, not globally unique transactions or the
global mempool. A positive reported block number counts as inclusion
metadata. Zero and missing block numbers remain unknown. Negative delays are
counted as ambiguous and excluded from delay statistics. Percentiles use
linear interpolation over nonnegative delays with positive block metadata.
These descriptive statistics cannot estimate inclusion probability.

Block summaries group by chain and positive block number across all input
dates. Their export date is the first observation date for the group.
Time summaries group by chain and UTC bucket. Rows with missing or negative
observation timestamps are excluded and counted in the manifest. The manifest records input
partitions, row counts and build settings.

The current store format also includes `replay_events` and `replay_blocks`.
Replay events aggregate arrival records by observer minute and inclusion
records by reported block minute, transaction type, and priority-fee band.
These are archive record counts; repeat observations are not deduplicated. The
API bounds replay event queries to six hours and 5,000 rows, and block queries
to seven days and 5,000 rows. `replay_periods` reports available UTC dates.

Format 3 adds `pressure_events`, indexed by minute and grouped by event kind,
priority fee cap band, transaction type and recorded source value. It stores
record counts, sums of known gas limits and counts with known gas limits.
See [Mempool Observatory](mempool-observatory.md) for query and display semantics.

## Performance

The benchmark warms the connection and query once, then reports elapsed
query time including fetching rows. It reports p50, p95 and maximum time,
platform, logical CPU count, memory, query settings, input size and database size. The 200 ms target applies to
bounded warm queries. Cold opening, building, and exporting are separate
operations. Measure representative ranges on the deployment hardware.

## Local measurement

A full local build used 195,147,751 rows from 180 daily partitions. The indexed
database was 1,248,604,160 bytes. On macOS arm64 with 10 logical CPUs and
64 GiB of memory, 50 warm queries per range produced the following results.
Queries ran sequentially on one connection with DuckDB's default settings.
Time ranges started at 2026-06-04 00:00 UTC and spanned 60 seconds, one hour,
one day and 30 days respectively. The block range started at 25,240,302 and
spanned 60 blocks.

| Resolution | Rows returned | p50 ms | p95 ms |
| --- | ---: | ---: | ---: |
| Second | 60 | 0.992 | 1.191 |
| Minute | 60 | 0.841 | 1.081 |
| Hour | 24 | 0.514 | 0.681 |
| Day | 30 | 0.507 | 0.675 |
| Block | 60 | 1.719 | 1.915 |

These results cover the example ranges above and do not establish a latency
guarantee for cold queries or concurrent workloads.

A second-level query spanning 10,000 seconds returned 9,996 rows. Across
20 warm iterations, p50 was 18.154 ms and p95 was 21.133 ms. This used one
connection with 10 query threads on the same machine.

Format 4 adds the indexed transaction and observation tables used by the
[transaction explorer](transaction-explorer.md). Rebuild older stores before
starting the API with this version.

Format 5 adds chain aware pressure aggregates and stored snapshot metadata.
See the [historical API](historical-api.md) for endpoint and pagination details.
