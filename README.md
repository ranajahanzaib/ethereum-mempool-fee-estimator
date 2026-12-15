# BlockSignal

**Understand the queue. Predict inclusion.**

BlockSignal is an Ethereum transaction inclusion research platform. It acquires public Flashbots Mempool Dumpster metadata, preserves timestamp ambiguity and exact fee quantities, and exposes protocol fee eligibility through a Rust API. It does not claim global mempool visibility: archive observations are relative to collection sources.

![BlockSignal overview showing 195,147,751 observed transactions and live EIP-1559 fee eligibility calculation](docs/screenshots/overview.png)

## Capabilities and limitations

BlockSignal provides public metadata acquisition, schema validation, Parquet normalization, descriptive inclusion-delay analysis, exact fee eligibility calculations, and a responsive web workspace. A reference acquisition of 180 Flashbots archives covering 2026-06-04 through 2026-11-30 passed validation and normalization. It contained 195,147,751 unique transaction records, including 13,758,042 negative slot-timestamp delays, which are preserved and marked timing-ambiguous. Reproduce the run with the commands below; raw and derived data are intentionally excluded from Git.

All rows in the reference dataset contain inclusion metadata. They do not provide a comparable pending or right-censored cohort, so no inclusion-probability model is trained or served. The prediction API returns `503` while no validated model is available. Execution-layer enrichment, censoring-aware labels, model evaluation and inference, replay, and transaction lookup are not available in this version.

## Observatory showcase

![BlockSignal observatory displaying 180 days of observed inclusion delay quantiles and the coverage ledger](docs/screenshots/observatory.png)

*Daily observed inclusion delay (median and 90th percentile on a log-seconds axis across `n=181,389,709` nonnegative slot-timestamp observations) alongside the 180-day Flashbots coverage ledger and CSV export.*

## Quickstart

Requirements: current Node.js with pnpm, Rust/Cargo, Python 3.12+, and uv.

```bash
make setup
make download-quickstart
make validate-data
make normalize
make build-analytics
```

The default quickstart profile requests yesterday's archive, which may not have been published yet. Choose a completed day explicitly if needed:

```bash
make download-quickstart START=2026-11-30 END=2026-11-30
```

Run the user interface and API in separate terminals:

```bash
cd apps/web && pnpm dev
```

```bash
cd services/api && API_BIND=127.0.0.1:8080 API_CORS_ORIGIN=http://localhost:3000 cargo run
```

The UI reads local coverage from `datasets/manifests/coverage.json` and timing aggregates from `datasets/aggregates/daily-inclusion-timing.json`. Configure `BLOCKSIGNAL_COVERAGE_FILE` and `BLOCKSIGNAL_TIMING_FILE` when running it from a different directory or deployment. The observatory supports CSV export of daily descriptive timing data. No RPC endpoint or paid service is needed for acquisition and normalization.

The container stack is configured with Docker Compose:

```bash
docker compose up --build
docker compose --profile pipeline run --rm pipeline download --profile quickstart --data-dir datasets
docker compose --profile pipeline run --rm pipeline normalize-all --data-dir datasets
```

## Dataset and provenance

The primary source is the [Flashbots Mempool Dumpster](https://github.com/flashbots/mempool-dumpster), published under CC0. The archive publishes daily Parquet, metadata CSV ZIP, source-log CSV ZIP, and summaries. BlockSignal's downloader uses the published monthly index to discover available metadata CSV archives; it does not infer that a missing date is an empty day. See [Dataset notes](docs/datasets.md) and [Timestamp semantics](docs/timestamp-semantics.md).

```bash
uv run blocksignal download --profile quickstart --data-dir datasets
uv run blocksignal download --start 2026-11-01 --end 2026-11-30 --data-dir datasets
uv run blocksignal validate --data-dir datasets
uv run blocksignal normalize-all --data-dir datasets
uv run blocksignal aggregate-timing --data-dir datasets
uv run blocksignal build-families --data-dir datasets
```

The [frontend workspace guide](docs/frontend-stack.md) describes the shared packages and development checks. The [workspace shell guide](docs/workspace-shell.md) covers navigation and keyboard controls. The [coverage guide](docs/data-quality.md#coverage-workspace) and [workspace preferences](docs/workspace-preferences.md) describe the data, methodology and settings routes.

The [analytical storage guide](docs/analytics.md) covers indexed DuckDB summaries, partitioned exports and bounded queries. The [Rust crates guide](docs/rust-crates.md) covers protocol decoding and the read-only analytics pool.

The [submission-time feature guide](docs/feature-engineering.md) explains the feature registry and optional base-fee snapshots.

The [same-nonce family export](docs/replacement-families.md) reports observed competition and execution fee bumps without inferring cancellation or eviction. It requires additional temporary disk space.

The research profile requests six months by default. The reference run used about 19 GB for compressed archives and 31 GB for normalized Parquet; allow additional disk space for processing. This version acquires metadata CSV ZIPs only. It does not acquire execution-layer blocks or source-log archives.

## Architecture

```text
Flashbots monthly index → async metadata acquisition → checksummed manifest
                                                ↓
                               schema adapter → normalized Parquet
                                                ↓
                      Next.js coverage UI ← local coverage manifest
                                                ↓
                  Axum API: exact fee mechanics; no model loaded
```

Python/Polars handles archive processing and computes daily observed delay quantiles. The observatory shows those descriptive statistics only for included transactions, with negative delays separate and a visible selection caveat. Rust/Axum serves exact integer fee calculations. Next.js displays no inclusion probability until future work supplies a validated model. See [Architecture](docs/architecture.md).

## Commands

`make doctor`, `make test`, `make lint`, and `make build` run environment checks and builds. `make train-baseline` stops when the dataset does not establish censoring-aware outcomes. See [project capabilities](docs/capabilities.md) and [limitations](docs/limitations.md) for the available workflows and research constraints.

## API

- `GET /health` reports API health and the unavailable model status.
- `POST /v1/fees/calculate` accepts exact wei strings for `legacy`, `dynamic`, and `blob` transaction types. Dynamic/blob execution-fee eligibility uses EIP-1559 fee caps; blob fee is not separately calculated yet.
- `POST /v1/fees/next-base-fee` calculates the protocol-determined child base fee from parent base fee and gas usage.
- `POST /v1/predictions` returns `503` while there is no validated model.

Example fee eligibility request:

```bash
curl -s -X POST http://127.0.0.1:8080/v1/fees/calculate \
  -H "content-type: application/json" \
  -d '{"tx_type":"dynamic","base_fee_wei":"15000000000","max_fee_wei":"30000000000","max_priority_fee_wei":"2000000000"}'
```

```json
{
  "eligible": true,
  "effective_priority_fee_wei": "2000000000",
  "max_fee_wei": "30000000000",
  "estimated_execution_cost_wei": null
}
```

See [API notes](docs/api.md). The fee formulas follow [EIP-1559](https://eips.ethereum.org/EIPS/eip-1559).

## Development and evaluation

```bash
make test
make lint
make build
```

Tests use small deterministic fixtures and do not represent research results. No model metrics or benchmark claims are published because a censoring-aware chronological experiment has not yet been completed.

## Community

See the [contribution guide](CONTRIBUTING.md), [Code of Conduct](CODE_OF_CONDUCT.md), and [security policy](.github/SECURITY.md) for project participation and reporting.

## License & Custom Work

[![Hire me](https://img.shields.io/badge/Open%20to%20work-work%40withrana.com-brightgreen)](mailto:work@withrana.com) [![LinkedIn](https://img.shields.io/badge/LinkedIn-workwithrana-0A66C2?style=flat&logo=linkedin&logoColor=white)](https://www.linkedin.com/in/workwithrana)
[![Upwork](https://img.shields.io/badge/Upwork-Hire%20Me-14A800?style=flat&logo=upwork&logoColor=white)](https://www.upwork.com/freelancers/~01bbcf6edb91a8df5f)
[![Contra](https://img.shields.io/badge/Contra-Hire%20Me-000000?style=flat)](https://contra.com/ranajahanzaib/)

**License:** MIT, see [LICENSE](LICENSE). Free for personal, academic, and commercial use. Flashbots Mempool Dumpster source data is CC0; attribution and source provenance are retained in generated manifests.

**Author:** Rana Jahanzaib

**Need this built for your stack?** Email me what you're working on: work@withrana.com
