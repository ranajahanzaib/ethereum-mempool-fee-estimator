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
        print(f"Matched Python and Rust results for {len(cases)} snapshot queries.")


if __name__ == "__main__":
    main()
