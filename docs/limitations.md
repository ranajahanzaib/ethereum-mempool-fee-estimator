# Limitations

- Collection sources observe only a portion of the global transaction propagation network.
- A first observed timestamp is not a broadcast timestamp.
- Negative slot-timestamp delays are ambiguous and are preserved as such.
- Current acquisition covers 180 metadata archives locally; historical blockchain enrichment and source-log coverage are absent.
- The 180-day slice has no non-included/right-censored cohort suitable for estimating inclusion probabilities.
- No model has been trained or evaluated; no prediction, calibration, or performance metrics are available.
- Observed same-nonce competition and fee bumps can be exported. Confirmed replacement, cancellation, eviction, and nonce invalidation are not identifiable from the current pipeline.
- The UI's network history, replay, explorer, and model comparison remain unavailable until their data and services exist.
