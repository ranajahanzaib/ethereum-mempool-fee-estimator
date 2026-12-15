# Capabilities

## Available

- Download daily Flashbots Mempool Dumpster metadata archives by date range with quickstart, standard, and research profiles.
- Validate archive checksums, ZIP integrity, and source schema; normalize daily records to Parquet while preserving exact fee values and source timing fields.
- Aggregate daily descriptive statistics for observed inclusion delays and export them as CSV.
- Build [indexed multi-resolution summaries](analytics.md) with DuckDB and partitioned Parquet exports.
- Generate [submission-time features](feature-engineering.md) with an optional backward-as-of base-fee snapshot join and a machine-readable registry.
- Export observed same-nonce families and execution fee bumps across normalized partitions. See [family semantics](replacement-families.md).
- Calculate legacy and EIP-1559 fee eligibility and the protocol-determined next-block base fee through the Rust API.
- Inspect local dataset coverage, missing archive days, and timing ambiguity in the web workspace.

## Unavailable

- Inclusion probability and waiting-time predictions. The reference archives contain inclusion metadata for every transaction and do not establish a comparable pending or right-censored cohort.
- Historical execution-layer enrichment, point-in-time network reconstruction, verified replacement or cancellation outcomes, and censoring-aware labels.
- Trained or calibrated models, model export and Rust inference, transaction lookup, historical replay, and live provider mode.

The prediction API returns HTTP `503` until a validated model and compatible feature data are available. Descriptive delay statistics are conditional on observed inclusion and must not be interpreted as queue pressure or inclusion probabilities. See the [dataset card](dataset-card.md), [survival analysis](survival-analysis.md), and [limitations](limitations.md).

## Local checks

The repository's automated checks are `make test`, `make lint`, and `make build`. Docker Compose files are provided, but image builds and production deployment have not yet been verified.
