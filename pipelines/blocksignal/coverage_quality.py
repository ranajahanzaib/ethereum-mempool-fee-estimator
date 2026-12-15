"""Publish bounded, per-partition quality summaries for the coverage page."""
from __future__ import annotations

import json
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

import polars as pl

FEATURES = ("sender", "nonce", "gas_limit", "value_wei", "tx_type", "sources")


def summarize_partition(path: Path) -> dict:
    frame = pl.scan_parquet(path)
    columns = set(frame.collect_schema().names())
    if "tx_hash" not in columns:
        raise ValueError(f"{path.name}: missing tx_hash")
    expressions = [pl.len().alias("rows"), pl.col("tx_hash").drop_nulls().n_unique().alias("unique_hashes"), pl.col("tx_hash").count().alias("hashed_rows")]
    for name in FEATURES:
        if name in columns:
            expressions.append((pl.col(name).is_null() | (pl.col(name).cast(pl.String) == "")).sum().alias("missing_" + name))
    if "block_number" in columns:
        expressions.append((pl.col("block_number").cast(pl.Int64, strict=False) > 0).fill_null(False).sum().alias("reported_blocks"))
    if "inclusion_delay_ms" in columns:
        expressions.append((pl.col("inclusion_delay_ms").cast(pl.Int64, strict=False) < 0).fill_null(False).sum().alias("negative_delays"))
    stats = frame.select(expressions).collect(engine="streaming").row(0, named=True)
    types = {}
    if "tx_type" in columns:
        types = dict(frame.select(pl.col("tx_type").cast(pl.String).fill_null("unknown"))
                     .group_by("tx_type").len().sort("tx_type").collect(engine="streaming").iter_rows())
    sources = {}
    if "sources" in columns:
        # Preserve source values as published. They may encode multiple sources.
        groups = (frame.select(pl.col("sources").cast(pl.String).fill_null("unknown"))
                  .group_by("sources").len().sort("len", descending=True).limit(21).collect(engine="streaming"))
        sources = dict(groups.head(20).iter_rows())
        if groups.height > 20:
            sources["Other source values"] = stats["rows"] - sum(sources.values())
    return {
        "rows": stats["rows"], "unique_hashes": stats["unique_hashes"],
        "duplicate_hash_rows": stats["hashed_rows"] - stats["unique_hashes"],
        "missing_features": {name: stats["missing_" + name] for name in FEATURES if "missing_" + name in stats},
        "reported_blocks": stats.get("reported_blocks"), "negative_delays": stats.get("negative_delays"),
        "transaction_types": types, "source_values": sources,
    }


def build_coverage_quality(data_dir: Path) -> dict:
    paths = sorted((data_dir / "normalized").glob("*.parquet"))
    if not paths:
        raise FileNotFoundError("no normalized partitions found")
    partitions = {path.name: summarize_partition(path) for path in paths}
    result = {"version": 1, "generated_at": datetime.now(timezone.utc).isoformat(), "partitions": partitions}
    target = data_dir / "manifests" / "quality.json"
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = target.with_suffix(".json.tmp")
    temporary.write_text(json.dumps(result, indent=2) + "\n")
    temporary.replace(target)
    return {"path": str(target), "partitions": len(partitions)}
