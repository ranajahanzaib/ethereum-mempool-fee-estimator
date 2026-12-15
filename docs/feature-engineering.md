# Submission-time feature engineering

Normalization adds transaction and UTC calendar features to each daily Parquet
partition. The feature registry is available through
`blocksignal feature-registry` as JSON. It records each feature's source, type,
unit, transformation, availability, missing-value policy, expected range, and
serving compatibility.

The registry is the allowlist for feature consumers. Normalized files also
contain source and outcome columns for research and auditing. Those columns
must stay outside submission-time model inputs. The transformation reads
transaction fields and the observation timestamp. It never reads inclusion
blocks, receipt gas usage, outcomes, later sightings, or future nonce state.

## Base-fee snapshots

The Flashbots metadata alone does not provide a verified base fee known at
submission. Headroom and ratio remain null without a suitable snapshot.
To supply one, pass a Parquet file to either normalization command.

```bash
blocksignal normalize datasets/raw/2026-06-04.csv.zip \
  --output datasets/normalized/2026-06-04.parquet \
  --base-fee-snapshots snapshots.parquet
blocksignal normalize-all --data-dir datasets --base-fee-snapshots snapshots.parquet
```

The snapshot file must contain `chain_id`, `known_base_fee_wei` and
`base_fee_available_at_ms`. The last field is the UTC Unix millisecond time
when the fee became known to the observer. Supply verified availability times
and fees for the matching chain. The normalizer selects the latest snapshot
available at or before each observation. Duplicate chain and availability
pairs are rejected. A missing earlier snapshot produces null fee features.
The command does not acquire or validate the provenance of snapshots.

Legacy and access-list transactions use gas price as their execution fee cap.
Dynamic, blob and set-code transactions use the execution max fee. Headroom is
an exact signed decimal string in wei. The ratio is a floating-point feature
and is null when the base fee is zero. Blob fees are separate.

## Other feature semantics

Transaction types outside the supported set map to `unknown`. Blob status
is null for unknown types. A missing recipient in a present recipient column
indicates creation for supported creation types. An absent column or an
unsupported combination produces null. A function selector is emitted only
for a call with at least four calldata bytes and a valid four-byte selector.

Weekdays use Monday as zero. Hour and weekday cyclical features use the
corresponding UTC integer hour and weekday. Serving implementations must
match the Python reference before model deployment. No serving parity or
model performance is claimed.

Automated tests check future outcome changes, future fee snapshots, chain
isolation, exact fee arithmetic, missing values, and calendar boundaries.
