# Reproducibility

Dependency resolutions are committed in `uv.lock`, `pnpm-lock.yaml`, and `Cargo.lock`. Every acquired archive receives a SHA-256 manifest record. To reproduce the six-month reference acquisition and derived timing aggregate, run:

```bash
make download-research START=2026-06-04 END=2026-11-30
make validate-data
make normalize
make build-analytics
```

Generated data remains outside Git and is downloaded from the public Flashbots archive. No model experiment is available because no model has been trained or evaluated.
