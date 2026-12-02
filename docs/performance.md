# Performance

No production performance benchmark is published. Current normalization reads one daily metadata archive at a time and writes compressed Parquet; API fee calculations use fixed-size integer arithmetic. A valid benchmark must record hardware, dataset size, memory, concurrency, run parameters, and whether the result measures cold or cached operation.
