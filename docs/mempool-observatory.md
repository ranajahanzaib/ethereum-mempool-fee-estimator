# Mempool Observatory

The `/mempool` workspace displays recorded archive arrivals and reported
inclusions by UTC time and priority fee cap. Drag across the landscape or use
the selection controls to update rates, fee distributions and source coverage.
The date, time window, transaction type and source controls filter the view.
Playback advances the window through the selected day.

The canvas uses logarithmic decade bands in gwei, with separate bands for zero
and unknown values. Brightness represents records or the sum of recorded gas
limits. Gas limits are not gas consumed. Source values are preserved as
recorded; `unknown` means no source value was supplied. The source panel
compares values within the selected time, fee and type filters.

The archive contains observations, not complete network snapshots. Records can
repeat, and arrival and inclusion rates use different timestamps. Priority fee
caps are not effective tips: calculating those requires a contemporaneous base
fee. Blank cells indicate no recorded values, not proof of an empty mempool.
Source coverage and gas fields may be missing. No global backlog or inclusion
probability is inferred.

Build the indexed store with `make build-duckdb` after normalization. Existing
stores can be rebuilt with the pipeline's `build-duckdb --replace` command.
Restart the API after publishing a new store. The pressure endpoint accepts
minute-aligned windows up to 24 hours and returns at most 120 time columns and
ten fee bands. It is described in `services/api/src/openapi.json`.
