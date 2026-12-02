# Contributing

Contributions that improve the data pipeline, protocol correctness, research methodology, accessibility, or documentation are welcome. For larger changes, open an issue first to discuss scope and evidence requirements.

## Development setup

```bash
git clone https://github.com/ranajahanzaib/ethereum-mempool-fee-estimator.git
cd ethereum-mempool-fee-estimator
make setup
```

Create a feature branch before making changes. Keep downloaded datasets, model artifacts, credentials, and local environment files out of commits.

## Validation

Run the checks relevant to the change before opening a pull request:

```bash
make test
make lint
make build
```

Changes to data processing should include deterministic fixture tests. Changes to analytical claims must preserve source provenance, point-in-time boundaries, timestamp ambiguity, and censoring semantics. Do not add fabricated observations, predictions, metrics, or benchmark results. Keep wei quantities exact and do not classify unknown transactions as dropped or right-censored without evidence.

## Pull requests and issues

Describe the problem, the change, and the validation performed. Include screenshots for visible interface changes and document any data or API contract changes. Report reproducible bugs with the command or workflow, expected behavior, actual behavior, and relevant environment details. Do not include API keys, private URLs, or sensitive data in issues or pull requests.
