# Datasets

The downloader discovers daily metadata CSV ZIP files from Flashbots' month index pages and records source URL, date, local path, size, SHA-256, acquisition timestamp, row count, schema fingerprint, validation, and processing state. Missing dates are recorded in the acquisition manifest. Archives are public-domain CC0.

Use `blocksignal download --profile quickstart|standard|research`; profiles cover 1, 30, and 180 days by default. Override the range with `--start` and `--end`. The research profile is an acquisition target, not a claim that all requested dates are present or complete. Raw and normalized data are gitignored.

This version acquires metadata CSV ZIPs only. Raw transaction payloads, source logs, and canonical execution-layer blocks are not included.
