import json
from datetime import date
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

import polars as pl

from blocksignal.ingest import days
from blocksignal.process import aggregate_inclusion_timing, normalize


def test_days_includes_both_endpoints():
    assert list(days(date(2026, 1, 1), date(2026, 1, 3))) == [date(2026, 1, 1), date(2026, 1, 2), date(2026, 1, 3)]


def test_normalization_preserves_negative_slot_delay_as_ambiguous(tmp_path: Path):
    root = tmp_path / "datasets"
    raw = root / "raw"
    raw.mkdir(parents=True)
    archive = raw / "2026-01-01.csv.zip"
    csv = "timestamp_ms,hash,chain_id,from,to,value,nonce,gas,gas_price,gas_tip_cap,gas_fee_cap,data_size,data_4bytes,sources,included_at_block_height,included_block_timestamp_ms,inclusion_delay_ms,tx_type\n"
    csv += "1767225600000,0xabc,1,0xaaa,0xbbb,0,1,21000,10,2,20,0,0x00000000,[],100,1767225599999,-1,2\n"
    csv += "1767225600000,0xabc,1,0xaaa,0xbbb,0,1,21000,10,2,20,0,0x00000000,[],100,1767225599999,-1,2\n"
    with ZipFile(archive, "w", compression=ZIP_DEFLATED) as zipped:
        zipped.writestr("2026-01-01.csv", csv)

    result = normalize(archive, root / "normalized" / "2026-01-01.parquet")
    row = pl.read_parquet(root / "normalized" / "2026-01-01.parquet").row(0, named=True)
    assert result["rows"] == 1
    assert result["source_rows"] == 2
    assert result["duplicate_rows_removed"] == 1
    assert row["inclusion_delay_ms"] == -1
    assert row["source_inclusion_delay_ms"] == "-1"
    assert row["duration_lower_bound_ms"] == 0
    assert row["timing_quality"] == "same_slot_ambiguous"
    assert row["outcome"] == "included"


def test_unknown_inclusion_is_not_labeled_as_dropped(tmp_path: Path):
    root = tmp_path / "datasets"
    raw = root / "raw"
    raw.mkdir(parents=True)
    archive = raw / "2026-01-02.csv.zip"
    csv = "timestamp_ms,hash,chain_id,from,to,value,nonce,gas,gas_price,gas_tip_cap,gas_fee_cap,data_size,data_4bytes,sources,included_at_block_height,included_block_timestamp_ms,inclusion_delay_ms,tx_type\n"
    csv += "1767312000000,0xdef,1,0xaaa,0xccc,0,2,21000,10,2,20,0,0x00000000,[],,,,2\n"
    with ZipFile(archive, "w", compression=ZIP_DEFLATED) as zipped:
        zipped.writestr("2026-01-02.csv", csv)

    normalize(archive, root / "normalized" / "2026-01-02.parquet")
    row = pl.read_parquet(root / "normalized" / "2026-01-02.parquet").row(0, named=True)
    assert row["outcome"] == "unknown_outcome"
    assert row["duration_lower_bound_ms"] is None


def test_timing_aggregate_excludes_negative_delay_from_quantiles(tmp_path: Path):
    normalized = tmp_path / "datasets" / "normalized"
    normalized.mkdir(parents=True)
    pl.DataFrame({"inclusion_delay_ms": [-1, 0, 1000, 3000, None]}).write_parquet(normalized / "2026-01-01.parquet")
    pl.DataFrame({"inclusion_delay_ms": [-5]}).write_parquet(normalized / "2026-01-02.parquet")

    result = aggregate_inclusion_timing(tmp_path / "datasets")
    document = json.loads((tmp_path / "datasets" / "aggregates" / "daily-inclusion-timing.json").read_text())

    assert result["days"] == 2
    assert document["totals"]["rows"] == 6
    assert document["totals"]["timing_ambiguous_rows"] == 2
    assert document["daily"][0]["nonnegative_p50_ms"] == 1000
    assert document["daily"][0]["nonnegative_p90_ms"] == 2600
    assert document["daily"][1]["nonnegative_p50_ms"] is None


def test_normalization_exports_submission_features_with_asof_snapshot(tmp_path):
    root = tmp_path / "datasets"
    raw = root / "raw"
    raw.mkdir(parents=True)
    archive = raw / "2026-01-01.csv.zip"
    csv = "timestamp_ms,hash,chain_id,from,to,nonce,gas_fee_cap,gas_tip_cap,data_size,data_4bytes,inclusion_delay_ms,tx_type\n"
    csv += "100,0xabc,1,0xaaa,0xbbb,1,100,2,4,0x12345678,500,2\n"
    with ZipFile(archive, "w") as zipped:
        zipped.writestr("day.csv", csv)
    snapshots = pl.DataFrame({"chain_id": ["1", "1"], "known_base_fee_wei": ["80", "99"],
                              "base_fee_available_at_ms": [90, 101]})
    output = root / "normalized" / "day.parquet"
    normalize(archive, output, snapshots)
    result = pl.read_parquet(output).row(0, named=True)
    assert result["fee_cap_headroom_wei"] == "20"
    assert result["fee_cap_to_base_fee_ratio"] == 1.25
    assert result["function_selector"] == "0x12345678"
    assert result["transaction_type_category"] == "dynamic"
