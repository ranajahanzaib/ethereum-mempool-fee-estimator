"""Indexed DuckDB summaries and date-partitioned Parquet exports."""
from __future__ import annotations

import json
import os
import platform
import shutil
import time
from collections.abc import Callable
from pathlib import Path
from tempfile import TemporaryDirectory

import duckdb
import pyarrow.parquet as pq

from .transaction_index import build_transaction_index

RESOLUTIONS = {"second": 1_000, "minute": 60_000, "hour": 3_600_000, "day": 86_400_000, "block": None}
MAX_QUERY_ROWS = 10_000
FORMAT_VERSION = 5
REQUIRED_COLUMNS = {"chain_id", "observed_at_ms", "block_number", "inclusion_delay_ms"}

METRICS = """
    count(*) AS observed_transactions,
    count(*) FILTER (WHERE block_number > 0) AS included_transactions,
    count(*) FILTER (WHERE block_number IS NULL OR block_number <= 0) AS unknown_outcome_transactions,
    count(*) FILTER (WHERE block_number > 0 AND inclusion_delay_ms < 0) AS ambiguous_delay_transactions,
    count(valid_delay) AS nonnegative_delay_count,
    avg(valid_delay) AS mean_delay_ms,
    quantile_cont(valid_delay, [0.5, 0.9]) AS delay_quantiles,
    min(observed_at_ms) AS first_observed_at_ms,
    max(observed_at_ms) AS last_observed_at_ms
"""


def _literal(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def _summary_sql(resolution: str) -> str:
    width = RESOLUTIONS[resolution]
    bucket = f"(observed_at_ms // {width}) * {width}" if width else "block_number"
    condition = "" if width else "AND block_number > 0"
    return f"""
        WITH grouped AS (
            SELECT {bucket} AS bucket, chain_id, {METRICS}
            FROM observations
            WHERE observed_at_ms >= 0 {condition}
            GROUP BY bucket, chain_id
        )
        SELECT bucket, chain_id,
            DATE '1970-01-01' + CAST(first_observed_at_ms // 86400000 AS INTEGER) AS observation_date,
            observed_transactions, included_transactions, unknown_outcome_transactions,
            ambiguous_delay_transactions, nonnegative_delay_count, mean_delay_ms,
            delay_quantiles[1] AS delay_p50_ms, delay_quantiles[2] AS delay_p90_ms,
            first_observed_at_ms, last_observed_at_ms
        FROM grouped ORDER BY bucket, chain_id
    """


def build_analytics(
    data_dir: Path,
    output: Path | None = None,
    *,
    replace: bool = False,
    threads: int = 4,
    memory_limit: str = "4GB",
    progress: Callable[[str], None] | None = None,
) -> dict:
    """Build a complete store in staging before publishing it."""
    def report(message: str):
        if progress is not None:
            progress(message)

    paths = sorted((data_dir / "normalized").glob("*.parquet"))
    if not paths:
        raise FileNotFoundError(f"no normalized Parquet partitions found under {data_dir / 'normalized'}")
    for path in paths:
        try:
            columns = set(pq.read_schema(path).names)
        except (ValueError, OSError) as error:
            raise ValueError(f"{path}: invalid Parquet file: {error}") from error
        if missing := REQUIRED_COLUMNS - columns:
            raise ValueError(f"{path}: missing required columns: {', '.join(sorted(missing))}")
    if threads < 1:
        raise ValueError("threads must be positive")
    target = (output or data_dir / "analytics").resolve()
    source_dir = (data_dir / "normalized").resolve()
    if target == source_dir or target in source_dir.parents or source_dir in target.parents:
        raise ValueError("analytics output must be separate from normalized input")
    if target.exists():
        if not replace:
            raise FileExistsError(f"{target} already exists; use --replace to rebuild")
        manifest = target / "manifest.json"
        if not manifest.is_file() or not (target / "analytics.duckdb").is_file():
            raise ValueError("refusing to replace a directory without an analytics manifest and database")
        if json.loads(manifest.read_text()).get("format_version") not in (1, 2, 3, 4, FORMAT_VERSION):
            raise ValueError("refusing to replace an unrecognized analytics store")
    target.parent.mkdir(parents=True, exist_ok=True)
    started = time.monotonic()
    with TemporaryDirectory(prefix=".analytics-", dir=target.parent) as temp:
        root = Path(temp)
        staging = root / "build"
        scratch = staging / ".scratch"
        scratch.mkdir(parents=True)
        config = {"threads": str(threads), "memory_limit": memory_limit, "temp_directory": str(scratch),
                  "preserve_insertion_order": "false"}
        connection = duckdb.connect(str(staging / "analytics.duckdb"), config=config)
        try:
            files = ", ".join(_literal(str(path.resolve())) for path in paths)
            optional = set().union(*(set(pq.read_schema(path).names) for path in paths))
            tx_type_expr = "CAST(tx_type AS VARCHAR)" if "tx_type" in optional else "NULL::VARCHAR"
            priority_expr = "TRY_CAST(priority_fee_wei AS HUGEINT)" if "priority_fee_wei" in optional else "NULL::HUGEINT"
            block_time_expr = "TRY_CAST(block_timestamp_ms AS BIGINT)" if "block_timestamp_ms" in optional else "NULL::BIGINT"
            source_expr = "CAST(sources AS VARCHAR)" if "sources" in optional else "NULL::VARCHAR"
            gas_expr = "TRY_CAST(gas_limit AS DOUBLE)" if "gas_limit" in optional else "NULL::DOUBLE"
            connection.execute(f"""
                CREATE TEMP VIEW observations AS
                SELECT CAST(chain_id AS VARCHAR) AS chain_id,
                       CAST(observed_at_ms AS BIGINT) AS observed_at_ms,
                       CAST(block_number AS BIGINT) AS block_number,
                       CAST(inclusion_delay_ms AS BIGINT) AS inclusion_delay_ms,
                       {tx_type_expr} AS tx_type,
                       {priority_expr} AS priority_fee_wei,
                       {block_time_expr} AS block_timestamp_ms,
                       CASE WHEN block_number > 0 AND inclusion_delay_ms >= 0
                            THEN inclusion_delay_ms END AS valid_delay
                FROM read_parquet([{files}], union_by_name = true)
            """)
            report("Counting input observations")
            total, valid = connection.execute("""
                SELECT count(*), count(*) FILTER (WHERE observed_at_ms >= 0) FROM observations
            """).fetchone()
            # Repartition the projected observations by their actual UTC date.
            # Source filenames need not agree with their timestamps.
            report("Partitioning input by UTC date")
            daily_input = scratch / "daily-input"
            connection.execute(f"""
                COPY (
                    SELECT *, DATE '1970-01-01' + CAST(observed_at_ms // 86400000 AS INTEGER) AS observation_date
                    FROM observations WHERE observed_at_ms >= 0
                ) TO {_literal(str(daily_input))}
                (FORMAT PARQUET, PARTITION_BY (observation_date), COMPRESSION ZSTD)
            """)
            for resolution in RESOLUTIONS:
                connection.execute(f"CREATE TABLE summary_{resolution} AS {_summary_sql(resolution)} LIMIT 0")

            partitions = sorted(daily_input.glob("observation_date=*"))
            for index, partition in enumerate(partitions, 1):
                if index == 1 or index % 30 == 0 or index == len(partitions):
                    report(f"Building time summaries for date {index}/{len(partitions)}")
                files = _literal(str(partition / "*.parquet"))
                connection.execute(f"""
                    CREATE OR REPLACE TEMP VIEW observations AS
                    SELECT * FROM read_parquet({files}, hive_partitioning = false)
                """)
                date = partition.name.split("=", 1)[1]
                for resolution in ("second", "minute", "hour", "day"):
                    connection.execute(f"CREATE OR REPLACE TEMP TABLE batch AS {_summary_sql(resolution)}")
                    connection.execute(f"INSERT INTO summary_{resolution} SELECT * FROM batch")
                    destination = staging / "parquet" / f"resolution={resolution}" / f"observation_date={date}"
                    destination.mkdir(parents=True, exist_ok=True)
                    connection.execute(f"""
                        COPY batch TO {_literal(str(destination / "data.parquet"))}
                        (FORMAT PARQUET, COMPRESSION ZSTD)
                    """)
                    connection.execute("DROP TABLE batch")

            # A block can occur on more than one observation date. Hash partitioning
            # keeps all rows for a chain/block together for exact quantiles.
            report("Partitioning observations for block summaries")
            daily_files = _literal(str(daily_input / "*" / "*.parquet"))
            block_input = scratch / "block-input"
            if valid:
                connection.execute(f"""
                    COPY (
                        SELECT *, hash(chain_id, block_number) % 64 AS shard
                        FROM read_parquet({daily_files}, hive_partitioning = false)
                        WHERE block_number > 0
                    ) TO {_literal(str(block_input))}
                    (FORMAT PARQUET, PARTITION_BY (shard), COMPRESSION ZSTD)
                """)
            for shard in sorted(block_input.glob("shard=*")):
                files = _literal(str(shard / "*.parquet"))
                connection.execute(f"""
                    CREATE OR REPLACE TEMP VIEW observations AS
                    SELECT * FROM read_parquet({files}, hive_partitioning = false)
                """)
                connection.execute(f"INSERT INTO summary_block {_summary_sql('block')}")

            report("Building replay event and block summaries")
            replay_fee_band = """CASE
                WHEN TRY_CAST(priority_fee_wei AS HUGEINT) IS NULL THEN 'unknown'
                WHEN TRY_CAST(priority_fee_wei AS HUGEINT) < 100000000 THEN 'under_0_1_gwei'
                WHEN TRY_CAST(priority_fee_wei AS HUGEINT) < 1000000000 THEN '0_1_to_1_gwei'
                WHEN TRY_CAST(priority_fee_wei AS HUGEINT) < 5000000000 THEN '1_to_5_gwei'
                WHEN TRY_CAST(priority_fee_wei AS HUGEINT) < 20000000000 THEN '5_to_20_gwei'
                ELSE '20_gwei_or_more' END"""
            replay_observations = f"""
                SELECT CAST(chain_id AS VARCHAR) AS chain_id,
                       CAST(observed_at_ms AS BIGINT) AS observed_at_ms,
                       CAST(block_number AS BIGINT) AS block_number,
                       CAST(inclusion_delay_ms AS BIGINT) AS inclusion_delay_ms,
                       {tx_type_expr} AS tx_type,
                       {priority_expr} AS priority_fee_wei,
                       {block_time_expr} AS block_timestamp_ms,
                       {source_expr} AS source_value,
                       {gas_expr} AS gas_limit,
                       {replay_fee_band} AS fee_band,
                       CASE WHEN block_number > 0 THEN 'included' ELSE 'unknown' END AS recorded_outcome
                FROM read_parquet([{', '.join(_literal(str(path.resolve())) for path in paths)}], union_by_name = true)
            """
            connection.execute(f"""
                CREATE TABLE replay_events AS
                WITH events AS (
                    SELECT (observed_at_ms // 60000) * 60000 AS bucket, 'arrival' AS event_kind,
                           tx_type, fee_band, recorded_outcome, inclusion_delay_ms
                    FROM ({replay_observations}) WHERE observed_at_ms >= 0
                    UNION ALL
                    SELECT (block_timestamp_ms // 60000) * 60000 AS bucket, 'inclusion' AS event_kind,
                           tx_type, fee_band, recorded_outcome, inclusion_delay_ms
                    FROM ({replay_observations})
                    WHERE block_number > 0 AND block_timestamp_ms >= 0
                )
                SELECT bucket, event_kind, COALESCE(tx_type, 'unknown') AS tx_type, fee_band,
                       count(*) AS event_count,
                       count(*) FILTER (WHERE recorded_outcome = 'included') AS included_count,
                       count(*) FILTER (WHERE recorded_outcome = 'unknown') AS unknown_count,
                       count(*) FILTER (WHERE inclusion_delay_ms < 0) AS ambiguous_count
                FROM events GROUP BY bucket, event_kind, tx_type, fee_band
            """)
            connection.execute("CREATE INDEX idx_replay_events_bucket ON replay_events(bucket)")
            connection.execute(f"""
                CREATE TABLE replay_blocks AS
                SELECT block_timestamp_ms AS timestamp_ms, block_number, count(*) AS observed_transactions,
                       count(DISTINCT chain_id) AS chain_count
                FROM ({replay_observations})
                WHERE block_number > 0 AND block_timestamp_ms >= 0
                GROUP BY block_timestamp_ms, block_number
                ORDER BY timestamp_ms, block_number
            """)
            connection.execute("CREATE INDEX idx_replay_blocks_timestamp ON replay_blocks(timestamp_ms)")

            report("Building pressure landscape aggregates")
            # Decade bands in wei; zero and missing values remain separate.
            connection.execute(f"""
                CREATE TABLE pressure_events AS
                WITH classified AS (
                    SELECT *, CASE WHEN priority_fee_wei IS NULL OR priority_fee_wei < 0 THEN 0
                        WHEN priority_fee_wei = 0 THEN 1
                        WHEN priority_fee_wei < 1000000 THEN 2
                        WHEN priority_fee_wei < 10000000 THEN 3
                        WHEN priority_fee_wei < 100000000 THEN 4
                        WHEN priority_fee_wei < 1000000000 THEN 5
                        WHEN priority_fee_wei < 10000000000 THEN 6
                        WHEN priority_fee_wei < 100000000000 THEN 7
                        WHEN priority_fee_wei < 1000000000000 THEN 8 ELSE 9 END AS pressure_band
                    FROM ({replay_observations})
                ), events AS (
                    SELECT (observed_at_ms // 60000) * 60000 AS bucket, chain_id, 'arrival' AS kind,
                           pressure_band AS fee_band, tx_type, source_value, gas_limit
                    FROM classified WHERE observed_at_ms >= 0
                    UNION ALL
                    SELECT (block_timestamp_ms // 60000) * 60000 AS bucket, chain_id, 'inclusion' AS kind,
                           pressure_band AS fee_band, tx_type, source_value, gas_limit
                    FROM classified WHERE block_number > 0 AND block_timestamp_ms >= 0
                )
                SELECT bucket, chain_id, kind, fee_band, COALESCE(tx_type, 'unknown') AS tx_type,
                       COALESCE(NULLIF(source_value, ''), 'unknown') AS source,
                       count(*) AS records,
                       sum(CASE WHEN gas_limit >= 0 AND isfinite(gas_limit) THEN gas_limit ELSE 0 END) AS gas,
                       count(*) FILTER (WHERE gas_limit >= 0 AND isfinite(gas_limit)) AS gas_known
                FROM events GROUP BY bucket, chain_id, kind, fee_band, tx_type, source
            """)
            connection.execute("CREATE INDEX idx_pressure_events_bucket ON pressure_events(bucket)")

            report("Building transaction explorer index")
            build_transaction_index(connection, paths)

            report("Indexing summaries and exporting block partitions")
            counts = {}
            for resolution in RESOLUTIONS:
                connection.execute(f"CREATE INDEX idx_{resolution}_bucket ON summary_{resolution}(bucket)")
                counts[resolution] = connection.execute(f"SELECT count(*) FROM summary_{resolution}").fetchone()[0]
            counts["replay_events"] = connection.execute("SELECT count(*) FROM replay_events").fetchone()[0]
            counts["replay_blocks"] = connection.execute("SELECT count(*) FROM replay_blocks").fetchone()[0]
            counts["pressure_events"] = connection.execute("SELECT count(*) FROM pressure_events").fetchone()[0]
            counts["transactions"] = connection.execute("SELECT count(*) FROM transactions").fetchone()[0]
            if counts["block"]:
                destination = staging / "parquet" / "resolution=block"
                connection.execute(f"""
                    COPY (SELECT * FROM summary_block ORDER BY observation_date, bucket, chain_id)
                    TO {_literal(str(destination))}
                    (FORMAT PARQUET, PARTITION_BY (observation_date), COMPRESSION ZSTD)
                """)
            metadata = {
                "format_version": FORMAT_VERSION, "duckdb_version": duckdb.__version__,
                "source_partitions": [{"name": path.name, "bytes": path.stat().st_size} for path in paths],
                "input_rows": total, "valid_observation_rows": valid, "summary_rows": counts,
                "time_basis": "observer timestamp in UTC milliseconds",
            }
            connection.execute("CREATE TABLE data_metadata (manifest VARCHAR NOT NULL)")
            connection.execute("INSERT INTO data_metadata VALUES (?)", [json.dumps(metadata)])
            connection.execute("CHECKPOINT")
        finally:
            connection.close()
        shutil.rmtree(scratch, ignore_errors=True)
        manifest = {
            "format_version": FORMAT_VERSION, "duckdb_version": duckdb.__version__,
            "source_partitions": [{"name": path.name, "bytes": path.stat().st_size} for path in paths],
            "input_rows": total, "valid_observation_rows": valid, "summary_rows": counts,
            "threads": threads, "memory_limit": memory_limit,
            "build_seconds": round(time.monotonic() - started, 3),
            "time_basis": "observer timestamp in UTC milliseconds",
            "block_basis": "positive reported block number grouped by chain across observation dates",
        }
        (staging / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
        report("Publishing analytics store")
        previous = root / "previous"
        if target.exists():
            os.replace(target, previous)
        try:
            os.replace(staging, target)
        except BaseException:
            if previous.exists():
                os.replace(previous, target)
            raise
    return {"path": str(target), **manifest}


class AnalyticsStore:
    """A read-only connection. Use a separate instance per concurrent worker."""

    def __init__(self, directory: Path):
        database = directory / "analytics.duckdb"
        if not database.is_file():
            raise FileNotFoundError(f"analytics database not found: {database}")
        self.connection = duckdb.connect(str(database), read_only=True)

    def close(self):
        self.connection.close()

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()

    def query(self, resolution: str, start: int, end: int, *, chain_id: str | None = None, limit: int = 1000) -> dict:
        """Read bucket starts in [start, end), in UTC milliseconds or block numbers."""
        if resolution not in RESOLUTIONS:
            raise ValueError("unknown resolution")
        width = RESOLUTIONS[resolution] or 1
        if start < 0 or end <= start or end > 2**63 - 1 or end - start > width * MAX_QUERY_ROWS:
            raise ValueError(f"range must be positive and at most {width * MAX_QUERY_ROWS} units")
        if not 1 <= limit <= MAX_QUERY_ROWS:
            raise ValueError(f"limit must be between 1 and {MAX_QUERY_ROWS}")
        predicate = " AND chain_id = ?" if chain_id is not None else ""
        args = [start, end] + ([chain_id] if chain_id is not None else []) + [limit + 1]
        cursor = self.connection.execute(f"""
            SELECT * FROM summary_{resolution}
            WHERE bucket >= ? AND bucket < ? {predicate}
            ORDER BY bucket, chain_id NULLS LAST LIMIT ?
        """, args)
        columns = [column[0] for column in cursor.description]
        rows = cursor.fetchall()
        return {"resolution": resolution, "truncated": len(rows) > limit,
                "rows": [dict(zip(columns, row, strict=True)) for row in rows[:limit]]}


def benchmark_analytics(directory: Path, resolution: str, start: int, end: int,
                        *, chain_id: str | None = None, iterations: int = 20, limit: int = 1000) -> dict:
    if not 1 <= iterations <= 1000:
        raise ValueError("iterations must be between 1 and 1000")
    with AnalyticsStore(directory) as store:
        result = store.query(resolution, start, end, chain_id=chain_id, limit=limit)
        query_threads, query_memory = store.connection.execute(
            "SELECT current_setting('threads'), current_setting('memory_limit')"
        ).fetchone()
        elapsed = []
        for _ in range(iterations):
            start_time = time.perf_counter()
            store.query(resolution, start, end, chain_id=chain_id, limit=limit)
            elapsed.append((time.perf_counter() - start_time) * 1000)
    elapsed.sort()
    manifest_path = directory / "manifest.json"
    manifest = json.loads(manifest_path.read_text()) if manifest_path.is_file() else {}
    try:
        host_memory = os.sysconf("SC_PHYS_PAGES") * os.sysconf("SC_PAGE_SIZE")
    except (AttributeError, OSError, ValueError):
        host_memory = None
    return {"resolution": resolution, "iterations": iterations, "warm": True,
            "start": start, "end": end, "chain_id": chain_id, "limit": limit,
            "input_rows": manifest.get("input_rows"), "query_threads": query_threads,
            "query_memory_limit": query_memory, "concurrent_queries": 1,
            "host_memory_bytes": host_memory,
            "rows": len(result["rows"]), "truncated": result["truncated"],
            "p50_ms": round(elapsed[(iterations - 1) // 2], 3),
            "p95_ms": round(elapsed[(95 * iterations + 99) // 100 - 1], 3),
            "max_ms": round(elapsed[-1], 3), "platform": platform.platform(),
            "machine": platform.machine(), "logical_cpus": os.cpu_count(),
            "database_bytes": (directory / "analytics.duckdb").stat().st_size}
