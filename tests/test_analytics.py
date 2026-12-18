import json
from pathlib import Path

import duckdb
import polars as pl
import pytest

from blocksignal.analytics import AnalyticsStore, benchmark_analytics, build_analytics


def write_partition(root: Path, name: str, rows: list[dict]):
    normalized = root / "normalized"
    normalized.mkdir(exist_ok=True)
    pl.DataFrame(rows).write_parquet(normalized / name)


def row(time, block, delay, chain="1"):
    return {"chain_id": chain, "observed_at_ms": time, "block_number": block, "inclusion_delay_ms": delay}


def test_indexed_summaries_and_partitioned_exports(tmp_path):
    write_partition(tmp_path, "a.parquet", [
        row(1000, 10, 100), row(1500, 10, 300), row(1999, 0, 0),
        row(2000, 11, -1), row(2000, 10, 50, "2"), row(None, 12, 5),
    ])
    write_partition(tmp_path, "b.parquet", [row(86_400_000, 10, 500), row(86_400_001, None, None)])
    result = build_analytics(tmp_path)
    assert result["input_rows"] == 8
    assert result["valid_observation_rows"] == 7
    assert result["summary_rows"] == {"second": 4, "minute": 3, "hour": 3, "day": 3, "block": 3, "replay_events": 2, "replay_blocks": 0, "pressure_events": 3, "transactions": 0}
    directory = tmp_path / "analytics"
    assert (directory / "parquet" / "resolution=second" / "observation_date=1970-01-01").is_dir()
    assert json.loads((directory / "manifest.json").read_text())["format_version"] == 5
    with duckdb.connect(str(directory / "analytics.duckdb"), read_only=True) as connection:
        assert connection.execute("SELECT count(*) FROM duckdb_indexes()").fetchone()[0] == 13
        assert connection.execute(
            "SELECT sum(observed_transactions) FROM read_parquet(?, hive_partitioning=true)",
            [str(directory / "parquet" / "resolution=second" / "**" / "*.parquet")],
        ).fetchone()[0] == 7
    with AnalyticsStore(directory) as store:
        first = store.query("second", 1000, 2000, chain_id="1")["rows"][0]
        assert first["observed_transactions"] == 3
        assert first["included_transactions"] == 2
        assert first["unknown_outcome_transactions"] == 1
        assert first["delay_p50_ms"] == 200
        assert first["delay_p90_ms"] == 280
        second = store.query("second", 2000, 3000, chain_id="1")["rows"][0]
        assert second["ambiguous_delay_transactions"] == 1
        assert second["delay_p50_ms"] is None
        block = store.query("block", 10, 11, chain_id="1")["rows"][0]
        assert block["observed_transactions"] == 3
        assert block["delay_p50_ms"] == 300
        assert store.query("second", 0, 3000, limit=1)["truncated"] is True


def test_replay_aggregates_arrivals_inclusions_fees_and_outcomes(tmp_path):
    write_partition(tmp_path, "a.parquet", [
        {**row(60_100, 10, 100), "block_timestamp_ms": "120000", "tx_type": "2", "priority_fee_wei": "1000000000"},
        {**row(60_900, 0, 0), "block_timestamp_ms": None, "tx_type": "2", "priority_fee_wei": "20000000000"},
        {**row(120_100, 11, -1), "block_timestamp_ms": "120000000", "tx_type": "0", "priority_fee_wei": None},
    ])
    build_analytics(tmp_path)
    with duckdb.connect(str(tmp_path / "analytics" / "analytics.duckdb"), read_only=True) as connection:
        arrivals = connection.execute(
            "SELECT tx_type, fee_band, event_count, included_count, ambiguous_count "
            "FROM replay_events WHERE bucket = 60000 AND event_kind = 'arrival' ORDER BY tx_type, fee_band"
        ).fetchall()
        assert arrivals == [("2", "1_to_5_gwei", 1, 1, 0), ("2", "20_gwei_or_more", 1, 0, 0)]
        assert connection.execute(
            "SELECT tx_type, fee_band, event_count, included_count, ambiguous_count "
            "FROM replay_events WHERE bucket = 120000 AND event_kind = 'arrival'"
        ).fetchall() == [("0", "unknown", 1, 1, 1)]
        inclusions = connection.execute(
            "SELECT bucket, event_count FROM replay_events WHERE event_kind = 'inclusion' ORDER BY bucket"
        ).fetchall()
        assert inclusions == [(120000, 1), (120000000, 1)]
        assert connection.execute("SELECT count(*) FROM replay_blocks").fetchone()[0] == 2


def test_pressure_bands_preserve_source_and_gas_coverage(tmp_path):
    write_partition(tmp_path, "a.parquet", [
        {**row(60_100, 10, 100), "block_timestamp_ms": "120000", "tx_type": "2",
         "priority_fee_wei": "1000000000", "gas_limit": "21000", "sources": "observer-a"},
        {**row(60_900, 0, 0), "block_timestamp_ms": None, "tx_type": "0",
         "priority_fee_wei": None, "gas_limit": None, "sources": None},
        {**row(120_100, 11, 0), "block_timestamp_ms": "120000", "tx_type": "2",
         "priority_fee_wei": "0", "gas_limit": "30000", "sources": "observer-a"},
    ])
    build_analytics(tmp_path)
    with duckdb.connect(str(tmp_path / "analytics" / "analytics.duckdb"), read_only=True) as connection:
        rows = connection.execute(
            "SELECT bucket, kind, fee_band, tx_type, source, records, gas, gas_known "
            "FROM pressure_events ORDER BY bucket, kind, fee_band"
        ).fetchall()
        assert rows == [
            (60000, "arrival", 0, "0", "unknown", 1, 0.0, 0),
            (60000, "arrival", 6, "2", "observer-a", 1, 21000.0, 1),
            (120000, "arrival", 1, "2", "observer-a", 1, 30000.0, 1),
            (120000, "inclusion", 1, "2", "observer-a", 1, 30000.0, 1),
            (120000, "inclusion", 6, "2", "observer-a", 1, 21000.0, 1),
        ]


def test_bounds_and_parameterized_filters(tmp_path):
    write_partition(tmp_path, "a.parquet", [row(1000, 10, 100)])
    build_analytics(tmp_path)
    with AnalyticsStore(tmp_path / "analytics") as store:
        assert store.query("second", 0, 2000, chain_id="' OR 1=1 --")["rows"] == []
        for args in [("bad", 0, 1), ("second", -1, 1), ("second", 10, 10), ("second", 0, 10_000_001)]:
            with pytest.raises(ValueError):
                store.query(*args)
        with pytest.raises(ValueError, match="limit"):
            store.query("second", 0, 2000, limit=0)
    benchmark = benchmark_analytics(tmp_path / "analytics", "second", 0, 2000, iterations=3)
    assert benchmark["warm"] is True
    assert benchmark["rows"] == 1
    assert benchmark["p95_ms"] >= 0


def test_rebuild_is_explicit_and_failed_build_preserves_store(tmp_path):
    write_partition(tmp_path, "a.parquet", [row(1000, 10, 100)])
    build_analytics(tmp_path)
    with pytest.raises(FileExistsError):
        build_analytics(tmp_path)
    write_partition(tmp_path, "b.parquet", [{"wrong": 1}])
    with pytest.raises(ValueError, match="missing required columns"):
        build_analytics(tmp_path, replace=True)
    (tmp_path / "normalized" / "b.parquet").unlink()
    # An unreadable partition must leave the existing store intact.
    (tmp_path / "normalized" / "bad.parquet").write_bytes(b"invalid parquet")
    with pytest.raises(ValueError, match="invalid Parquet"):
        build_analytics(tmp_path, replace=True)
    with AnalyticsStore(tmp_path / "analytics") as store:
        assert store.query("second", 0, 2000)["rows"][0]["observed_transactions"] == 1
    (tmp_path / "normalized" / "bad.parquet").unlink()
    result = build_analytics(tmp_path, replace=True)
    assert result["input_rows"] == 1
    with pytest.raises(ValueError, match="separate"):
        build_analytics(tmp_path, tmp_path / "normalized" / "output", replace=True)


def test_refuses_to_replace_unrelated_directory(tmp_path):
    write_partition(tmp_path, "a.parquet", [row(1000, 10, 100)])
    target = tmp_path / "other"
    target.mkdir()
    (target / "keep.txt").write_text("keep")
    with pytest.raises(ValueError, match="refusing"):
        build_analytics(tmp_path, target, replace=True)
    assert (target / "keep.txt").read_text() == "keep"


def test_empty_valid_observations_and_unknown_blocks(tmp_path):
    write_partition(tmp_path, "a.parquet", [row(None, 10, 1), row(-1, 0, 0)])
    result = build_analytics(tmp_path)
    assert result["valid_observation_rows"] == 0
    assert not any(result["summary_rows"].values())
    with AnalyticsStore(tmp_path / "analytics") as store:
        assert store.query("block", 0, 10)["rows"] == []
    write_partition(tmp_path, "a.parquet", [row(1000, 0, 0)])
    result = build_analytics(tmp_path, replace=True)
    assert result["summary_rows"]["block"] == 0
    with AnalyticsStore(tmp_path / "analytics") as store:
        summary = store.query("second", 0, 2000)["rows"][0]
        assert summary["unknown_outcome_transactions"] == 1
        assert summary["delay_p50_ms"] is None


def test_transaction_index_preserves_sources_conflicts_and_nonce_families(tmp_path):
    a, b, c = ("0x" + digit * 64 for digit in "abc")
    base = {"chain_id": "1", "sender": "0x123", "nonce": "7", "tx_type": "2",
            "max_fee_wei": "100", "priority_fee_wei": "10", "gas_limit": "21000"}
    write_partition(tmp_path, "a.parquet", [
        {**base, **row(60000, 10, -5), "tx_hash": a, "sources": "a", "block_timestamp_ms": 61000},
        {**base, **row(60001, 10, -6), "tx_hash": a, "sources": "b", "block_timestamp_ms": 61000},
        {**base, **row(62000, 0, None), "tx_hash": b, "sources": None, "max_fee_wei": "200"},
        {**base, **row(63000, 12, 50), "tx_hash": c, "sources": "a"},
        {**base, **row(63001, 13, 60), "tx_hash": c, "sources": "b"},
        {**base, **row(64000, 10, 10), "tx_hash": "invalid", "sources": "a"},
    ])
    build_analytics(tmp_path)
    with duckdb.connect(str(tmp_path / "analytics" / "analytics.duckdb"), read_only=True) as conn:
        rows = conn.execute("""
            SELECT tx_hash, observed_at_ms, fee_cap_wei, observation_count, source_count,
                   block_number, original_delay_ms, duration_lower_bound_ms, outcome, label_quality
            FROM transactions ORDER BY tx_hash
        """).fetchall()
        assert rows == [
            (a, 60000, "100", 2, 2, 10, -5, 0, "included", "timing_ambiguous"),
            (b, 62000, "200", 1, 0, None, None, None, "unknown_outcome", "outcome_unknown"),
            (c, 63000, "100", 2, 2, None, None, None, "conflicting_block_metadata", "conflicting"),
        ]
        assert conn.execute("SELECT count(*) FROM transactions WHERE chain_id='1' AND sender='0x123' AND nonce='7'").fetchone()[0] == 3
