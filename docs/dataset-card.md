# Dataset card: local research acquisition

## Source

Flashbots Mempool Dumpster, Ethereum mainnet, daily metadata CSV archives for 2026-06-04 through 2026-11-30 (180 requested days). The source project dedicates its data to CC0. The acquisition manifest records each archive URL and SHA-256; the source index is `https://mempool-dumpster.flashbots.net/ethereum/mainnet/`.

## Processing

All 180 archives passed ZIP CRC, source schema, and manifest SHA-256 validation; no requested dates were missing. Local raw archives occupy about 19 GB and normalized Parquet about 31 GB. Normalized records: 195,147,751 unique transaction hashes. Inclusion metadata is present on all rows. Negative slot-timestamp delay rows: 13,758,042; these are preserved as timing-ambiguous. The local descriptive aggregate counts 178,197,175 positive delay rows and summarizes daily nonnegative-delay median and p90 values; it is conditional on inclusion and not a prediction. Per-day checksums and row counts are recorded in the local, gitignored `datasets/manifests/flashbots.json`; aggregate counts are in `datasets/manifests/coverage.json` and `datasets/aggregates/daily-inclusion-timing.json`.

## Intended use and limitations

This is a six-month slice of transactions observed by Flashbots collection sources, not a complete global mempool. It has no non-included or independently right-censored comparison cohort and must not be used alone to estimate inclusion probability, drop risk, calibration, or chronological generalization. The archives are not committed to Git; these counts describe the locally acquired files.
