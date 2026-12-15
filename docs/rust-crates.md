# Rust protocol and analytics crates

The workspace provides three reusable libraries alongside the fee engine.

- `ethereum-core` defines exact unsigned wei amounts, supported transaction
  types, fee-cap validation and nonce-family keys. A missing chain ID denotes
  an unprotected legacy transaction.
- `transaction-decoder` decodes signed legacy, EIP-2930, EIP-1559 and
  EIP-4844 envelopes with Alloy. It recovers the sender and returns the signed
  fee fields, recipient, input and blob hashes. It rejects trailing bytes,
  unsupported types and invalid fee caps. Decoding does not validate chain
  state, intrinsic gas, blob proofs or inclusion.
- `analytics` opens the pipeline's `analytics.duckdb` read-only. A fixed pool
  supplies independent connections for bounded queries over the five summary
  resolutions. Queries use bound parameters and return a truncation flag.
  The pool waits up to five seconds for a connection. Call synchronous queries
  from a blocking worker when integrating with an asynchronous service.

Open a new analytics store when switching to a newly published snapshot.
Keep the old snapshot available until its readers have finished. The reader
and Python writer target DuckDB 2.0.1. The Rust crate builds DuckDB from the
bundled source, which requires a C++ compiler and can make the first build
significantly longer.

Run the Rust tests with `cargo test --locked --workspace`. To verify the
reader against a snapshot produced by the Python pipeline, run
`uv run python scripts/check_analytics_interop.py`. A local snapshot can
also be queried with

```bash
cargo run --locked -p analytics --example query_snapshot -- \
  datasets/analytics/analytics.duckdb second 0 10000 - 100
```

Time ranges use UTC milliseconds and block ranges use block numbers. The
start is inclusive and the end is exclusive. A dash omits the chain filter.
