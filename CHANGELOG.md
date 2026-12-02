# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Flashbots metadata acquisition, validation, normalization, and provenance manifests.
- Daily descriptive inclusion-delay aggregates and CSV export.
- Rust fee eligibility and next-block base-fee API.
- Next.js workspace with coverage reporting and explicit model-unavailable state.
- Contributor, security, data provenance, and research methodology documentation.

### Limitations

- No inclusion-probability model is trained or served because the available dataset does not establish a right-censored risk cohort.
- Execution-layer enrichment, historical replay, transaction lookup, and live mode are not available.
