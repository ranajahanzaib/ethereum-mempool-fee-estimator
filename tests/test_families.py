import json
from pathlib import Path

import polars as pl
import pytest

from blocksignal.families import build_replacement_families


def transaction(tx_hash, seen, cap="100", tip="10", **overrides):
    return {
        "chain_id": "1", "sender": "0xAbC", "nonce": "7", "tx_hash": tx_hash,
        "observed_at_ms": seen, "tx_type": "2", "max_fee_wei": cap,
        "priority_fee_wei": tip, "gas_price_wei": None, "block_number": None,
        **overrides,
    }


def partition(root: Path, name: str, rows: list[dict]):
    directory = root / "normalized"
    directory.mkdir(parents=True, exist_ok=True)
    pl.DataFrame(rows).write_parquet(directory / f"{name}.parquet")


def test_families_join_partitions_deduplicate_and_preserve_evidence(tmp_path):
    large = 2**100
    partition(tmp_path, "2026-01-01", [
        transaction("0xAA", 10, str(large), "10"),
        transaction("0xBB", 20, str(large + 1), "11", sender="0xabc", nonce="0x7"),
        transaction("0xCC", 30, "1", "1", chain_id="2"),
    ])
    partition(tmp_path, "2026-01-02", [
        transaction("0xaa", 15, "999", "99", block_number=123),
        transaction("0xDD", 40, str(large + 2), "9"),
        transaction("0xEE", 50, None, None),
        transaction("0xff", 60, sender=None),
    ])

    result = build_replacement_families(tmp_path)
    family, = [json.loads(line) for line in Path(result["path"]).read_text().splitlines()]
    assert result["input_rows"] == 7
    assert result["skipped_rows"] == 1
    assert result["families"] == 1
    assert result["competing_transactions"] == 4
    assert result["observed_fee_bumps"] == 1
    assert (family["chain_id"], family["sender"], family["nonce"]) == ("1", "0xabc", "7")
    a, b, d, e = family["members"]
    assert a["first_observed_at_ms"] == 10
    assert a["execution_fee_cap_wei"] == str(large)
    assert a["included_block_number"] == 123
    assert a["observed_fee_bump"] is None
    assert b["compared_to_hash"] == "0xaa" and b["observed_fee_bump"] is True
    assert d["observed_fee_bump"] is False
    assert e["observed_fee_bump"] is None
    assert all("cancellation" not in member for member in family["members"])


def test_simultaneous_observations_and_incompatible_fees_are_not_ordered(tmp_path):
    partition(tmp_path, "day", [
        transaction("a", 1),
        transaction("b", 2, "110", "11"),
        transaction("c", 2, "120", "12"),
        transaction("d", 3, "130", "13"),
        transaction("e", 4, tx_type="0", gas_price_wei="200"),
        transaction("f", 5, tx_type="1", gas_price_wei="220"),
    ])
    result = build_replacement_families(tmp_path)
    family = json.loads(Path(result["path"]).read_text())
    a, b, c, d, e, f = family["members"]
    assert b["observed_fee_bump"] is True
    assert c["observed_fee_bump"] is True
    assert d["compared_to_hash"] is None
    assert e["compared_to_hash"] is None
    assert f["compared_to_hash"] == "e" and f["observed_fee_bump"] is True


def test_conflicting_inclusion_metadata_remains_unknown(tmp_path):
    partition(tmp_path, "day1", [transaction("a", 2, block_number=10), transaction("b", 3)])
    partition(tmp_path, "day2", [transaction("a", 1, block_number=11)])
    result = build_replacement_families(tmp_path)
    a = json.loads(Path(result["path"]).read_text())["members"][0]
    assert a["first_observed_at_ms"] == 1
    assert a["included_block_number"] is None
    assert a["inclusion_metadata_conflict"] is True


def test_invalid_partition_does_not_replace_existing_export(tmp_path):
    partition(tmp_path, "bad", [{"tx_hash": "a"}])
    target = tmp_path / "families.jsonl"
    target.write_text("previous\n")
    with pytest.raises(ValueError, match="missing required columns"):
        build_replacement_families(tmp_path, target)
    assert target.read_text() == "previous\n"


def test_no_partitions_is_an_error(tmp_path):
    with pytest.raises(FileNotFoundError, match="no normalized"):
        build_replacement_families(tmp_path)


def test_zero_block_is_not_inclusion_evidence(tmp_path):
    partition(tmp_path, "day1", [
        transaction("a", 1, block_number=0),
        transaction("b", 2, block_number=100),
    ])
    result = build_replacement_families(tmp_path)
    a, b = json.loads(Path(result["path"]).read_text())["members"]
    assert a["included_block_number"] is None
    assert b["included_block_number"] == 100
