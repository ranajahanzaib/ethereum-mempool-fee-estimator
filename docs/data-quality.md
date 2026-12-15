# Data quality

The validator checks ZIP CRCs, exactly one CSV member, required source fields, and computes a SHA-256 checksum. The normalizer checks required columns, converts decimal protocol quantities to lossless strings, deduplicates on transaction hash, and retains source timing fields. It reports negative inclusion-delay observations separately.

The current validation does not reconcile transactions against canonical execution data, verify archive completeness, validate source-log joins, or establish follow-up cutoffs. A valid archive checksum is not evidence of complete mempool coverage.

The daily inclusion-timing aggregate reports median and 90th percentile of nonnegative `inclusion_delay_ms` among rows with inclusion metadata. Negative delays remain counted separately as timing-ambiguous; null values remain unknown. These are descriptive included-only statistics, not queue pressure, survival estimates, or inclusion probabilities. Rebuild the local artifact with `make build-analytics` after normalization.

## Coverage workspace

The web app's `/data` route reads the acquisition manifest from
`datasets/manifests/flashbots.json`. It displays recorded archive days,
missing dates, checksums, validation status and schema changes. The optional
quality snapshot adds per-partition distinct hashes, duplicate rows, missing
features, transaction types, reported source values and block metadata rates.

Build or refresh the snapshot after changing normalized partitions.

```bash
uv run blocksignal build-coverage-quality --data-dir datasets
```

The command scans the normalized Parquet files and publishes
`datasets/manifests/quality.json` atomically. It can require substantial I/O
on a full dataset. Distinct hashes are counted per partition and can repeat
across days. Duplicate rows removed during normalization are recorded in
newly generated acquisition manifests. Older manifests may lack that count.
Source values are shown as published, including combined or unknown values.
Only the most frequent 20 values per partition are retained. An unlisted
value has unknown coverage for that day.

Reported block metadata does not establish canonical enrichment. The current
archive does not establish a censoring rate. Missing quality snapshots and
unsupported metrics appear as unavailable. Set `BLOCKSIGNAL_DATA_DIR` to
override the dataset directory used by the web server.
