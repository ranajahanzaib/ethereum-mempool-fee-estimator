# Data quality

The validator checks ZIP CRCs, exactly one CSV member, required source fields, and computes a SHA-256 checksum. The normalizer checks required columns, converts decimal protocol quantities to lossless strings, deduplicates on transaction hash, and retains source timing fields. It reports negative inclusion-delay observations separately.

The current validation does not reconcile transactions against canonical execution data, verify archive completeness, validate source-log joins, or establish follow-up cutoffs. A valid archive checksum is not evidence of complete mempool coverage.

The daily inclusion-timing aggregate reports median and 90th percentile of nonnegative `inclusion_delay_ms` among rows with inclusion metadata. Negative delays remain counted separately as timing-ambiguous; null values remain unknown. These are descriptive included-only statistics, not queue pressure, survival estimates, or inclusion probabilities. Rebuild the local artifact with `make build-analytics` after normalization.
