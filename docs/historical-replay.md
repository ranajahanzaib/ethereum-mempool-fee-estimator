# Historical replay

The `/replay` workspace plays indexed archive observations by UTC date. It
provides play/pause, minute stepping, playback speed, timeline scrubbing,
date, event-kind, and transaction-type filters, reported-block navigation,
event counts, and priority-fee bands. Arrival and reported inclusion events are plotted as
minute aggregates in a canvas to keep rendering bounded.

Build the read-only analytics database after normalizing the archive:

```bash
make build-duckdb
docker compose up --build
```

The API reads `datasets/analytics/analytics.duckdb` through the
`BLOCKSIGNAL_ANALYTICS_DB` path. The page reports when the index is not
available. Its endpoints are documented in `services/api/src/openapi.json`.

This is a replay of collected records, not a reconstruction of the global
mempool. Arrival time means the archive observer's timestamp; inclusion time
uses reported block timestamp metadata. Repeated transaction observations are
counted as records. The archive does not provide complete point-in-time block
or mempool snapshots, a complete pending cohort, or a reliable record of
absence. Outcomes therefore remain the archive's recorded inclusion or
unknown labels, not inclusion probabilities. Fee bands use the available
priority-fee field and retain missing values as unknown. These limits are
shown in the workspace.
