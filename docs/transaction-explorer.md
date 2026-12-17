# Transaction explorer

Build the analytical store from normalized Parquet using `blocksignal build-duckdb`.
Format 4 adds the transaction index. Rebuild older stores with `--replace`
before starting the API with `BLOCKSIGNAL_ANALYTICS_DB` pointing to the new
`analytics.duckdb`. See [analytical storage](analytics.md) for build settings.

Open `/transactions` to search a complete hash, filter by UTC observation date,
execution fee cap, type, outcome and adjusted delay, sort columns, and choose
visible columns. Pagination runs on the server. CSV export streams all matching
rows in the selected order. Large exports can take time and require disk space
for the downloaded file.

The detail route shows the recorded observation timeline, reported inclusion,
original delay and adjusted lower bound, fee fields, same chain and nonce
family, and the observed minute summary. A negative source delay is preserved
and its lower bound is zero. A missing block is an unknown outcome. Conflicting
reported blocks are labeled as conflicting and do not establish an inclusion.
A shared nonce does not prove replacement. Source values are preserved as
reported and may describe more than one observer.

The index groups by chain and hash. It removes identical observation records
across partitions, selects the first recorded observation for submission fields,
and retains distinct source observations. The minute summary counts normalized
records, which can repeat across partitions. Fee values are submitted caps in
wei. Historical prediction comparisons are unavailable until a model trained
before the evaluated observation is registered.

The API bounds each page to 100 rows and each export batch to 10,000 rows.
Detail responses show up to 1,000 observations and family members and indicate
when either list is truncated. A hash present on multiple chains requires a
chain parameter. Unknown hashes return 404 and an unavailable store returns 503.
