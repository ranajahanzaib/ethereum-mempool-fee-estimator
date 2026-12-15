import json

import polars as pl
import pytest

from blocksignal.coverage_quality import build_coverage_quality, summarize_partition


def test_quality_summarizes_normalized_rows_and_publishes(tmp_path):
    normalized = tmp_path / "normalized"
    normalized.mkdir()
    path = normalized / "2024-01-01.parquet"
    pl.DataFrame({
        "tx_hash": ["a", "a", "b", None], "tx_type": ["2", "2", "0", None],
        "sources": ["observer", "observer", None, None], "block_number": [1, 2, None, 0],
        "inclusion_delay_ms": [-1, 2, None, 0], "nonce": ["1", None, "", "2"],
    }).write_parquet(path)
    result = summarize_partition(path)
    assert result["rows"] == 4
    assert result["unique_hashes"] == 2
    assert result["duplicate_hash_rows"] == 1
    assert result["reported_blocks"] == 2
    assert result["negative_delays"] == 1
    assert result["missing_features"]["nonce"] == 2
    assert result["source_values"] == {"observer": 2, "unknown": 2}
    build_coverage_quality(tmp_path)
    manifest = json.loads((tmp_path / "manifests" / "quality.json").read_text())
    assert manifest["partitions"][path.name] == result
    assert manifest["version"] == 1


def test_quality_rejects_missing_input_and_hash(tmp_path):
    with pytest.raises(FileNotFoundError):
        build_coverage_quality(tmp_path)
    path = tmp_path / "bad.parquet"
    pl.DataFrame({"nonce": ["1"]}).write_parquet(path)
    with pytest.raises(ValueError, match="tx_hash"):
        summarize_partition(path)
