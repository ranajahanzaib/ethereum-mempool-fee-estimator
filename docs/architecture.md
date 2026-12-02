# Architecture

Python acquisition and normalization stages write daily Parquet plus JSON provenance manifests. The Next.js server reads the coverage and timing aggregate files from the configured data directory. Rust/Axum exposes health, protocol fee eligibility, next-block base-fee calculation, and a prediction route that reports model unavailability.

Execution-layer enrichment, point-in-time snapshots, model registry loading, cross-language inference, and the remaining analysis endpoints are outside the current implementation. Predictions remain unavailable until compatible outcomes, features, and a validated model are present.
