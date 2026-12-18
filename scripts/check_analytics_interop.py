"""Verify the Rust reader against a snapshot produced by the Python pipeline."""
import json
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

import polars as pl

from blocksignal.analytics import AnalyticsStore, build_analytics


def build_query_example():
    # Reuse the workspace test build, including its bundled native library.
    output = subprocess.check_output([
        "cargo", "test", "--locked", "--workspace", "--no-run", "--message-format=json",
    ], text=True)
    for line in output.splitlines():
        artifact = json.loads(line)
        if (artifact.get("reason") == "compiler-artifact"
                and artifact["target"]["name"] == "query_snapshot"
                and artifact["target"]["kind"] == ["example"]
                and artifact.get("executable")):
            return artifact["executable"]
    raise RuntimeError("Snapshot query example was not built")


def main():
    query_example = build_query_example()
    with TemporaryDirectory() as temporary:
        root = Path(temporary)
        normalized = root / "normalized"
        normalized.mkdir()
        pl.DataFrame({
            "chain_id": ["1", "1", "1", "2", "1"],
            "observed_at_ms": [1000, 1500, 2000, 2000, 86_400_000],
            "block_number": [10, 10, 11, 10, 0],
            "inclusion_delay_ms": [100, 300, -1, 50, 0],
            "block_timestamp_ms": ["60000", "60000", "120000", "60000", None],
            "tx_type": ["2", "2", "0", "2", None],
            "priority_fee_wei": ["1000000000", "0", None, "1000000000", None],
            "gas_limit": ["21000", "21000", None, "30000", None],
            "sources": ["observer-a", "observer-a", None, "observer-b", None],
            "tx_hash": ["0x" + c * 64 for c in "abcde"],
            "sender": ["0x123"] * 5,
            "nonce": ["1", "1", "2", "1", "3"],
            "max_fee_wei": ["100", "200", None, "300", None],
        }).write_parquet(normalized / "sample.parquet")
        build_analytics(root)
        directory = root / "analytics"
        cases = [
            ("second", 0, 3000, None, 2),
            ("second", 0, 3000, "2", 10),
            ("minute", 0, 120_000, None, 10),
            ("hour", 0, 7_200_000, None, 10),
            ("day", 0, 172_800_000, None, 10),
            ("block", 10, 12, None, 10),
        ]
        with AnalyticsStore(directory) as store:
            for resolution, start, end, chain, limit in cases:
                expected = store.query(resolution, start, end, chain_id=chain, limit=limit)
                expected = json.loads(json.dumps(expected, default=str))
                output = subprocess.check_output([
                    query_example, str(directory / "analytics.duckdb"),
                    resolution, str(start), str(end), chain or "-", str(limit),
                ], text=True)
                actual = json.loads(output)
                if actual != expected:
                    raise AssertionError(f"{resolution}: expected {expected!r}, got {actual!r}")
        pressure = json.loads(subprocess.check_output([
            query_example, str(directory / "analytics.duckdb"), "pressure",
            "0", "180000", "0", "9", "2", "observer-a",
        ], text=True))
        assert pressure["bucket_width_ms"] == 60000
        assert [(c["bucket"], c["fee_band"], c["arrivals"], c["inclusions"])
                for c in pressure["cells"]] == [(0, 1, 1, 0), (0, 6, 1, 0), (60000, 1, 0, 1), (60000, 6, 0, 1)]
        assert pressure["cells"][0]["arrival_gas"] == 21000
        assert {s["source"] for s in pressure["sources"]} == {"observer-a", "observer-b"}
        page = json.loads(subprocess.check_output([
            query_example, str(directory / "analytics.duckdb"), "transactions",
        ], text=True))
        assert page["total"] == 5
        detail = json.loads(subprocess.check_output([
            query_example, str(directory / "analytics.duckdb"), "detail", "0x" + "a" * 64,
        ], text=True))
        assert len(detail["family"]) == 2
        assert detail["transaction"]["fee_cap_wei"] == "100"
        assert detail["observations"][0]["source"] == "observer-a"
        for metric in ("overview", "congestion", "arrival-rate", "fee-distribution", "inclusion-times", "sources"):
            page = json.loads(subprocess.check_output([
                query_example, str(directory / "analytics.duckdb"), "network", metric,
            ], text=True))
            assert page["rows"], metric
        manifest = json.loads(subprocess.check_output([
            query_example, str(directory / "analytics.duckdb"), "manifest",
        ], text=True))
        assert manifest["format_version"] == 5
        print(f"Matched Python and Rust results for {len(cases)} snapshot queries and pressure aggregates.")


if __name__ == "__main__":
    main()
