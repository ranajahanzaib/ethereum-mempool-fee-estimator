"""Streaming normalization and observer-relative outcome labels."""
from __future__ import annotations

import json
import hashlib
import math
import zipfile
from pathlib import Path

import polars as pl

from .features import add_submission_features, attach_known_base_fees

ALIASES = {
    "chain_id": "chain_id", "timestamp_ms": "observed_at_ms", "hash": "tx_hash",
    "from": "sender", "to": "recipient", "value": "value_wei", "nonce": "nonce",
    "gas": "gas_limit", "gas_price": "gas_price_wei", "gas_tip_cap": "priority_fee_wei",
    "gas_fee_cap": "max_fee_wei", "data_size": "calldata_bytes", "data_4bytes": "selector",
    "sources": "sources", "included_at_block_height": "block_number",
    "included_block_timestamp_ms": "block_timestamp_ms", "inclusion_delay_ms": "inclusion_delay_ms",
    "tx_type": "tx_type",
}


def normalize(archive: Path, output: Path, base_fee_snapshots: pl.DataFrame | None = None) -> dict:
    """Normalize one metadata archive. Decimal protocol quantities remain strings."""
    output.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(archive) as zipped:
        csv_names = [name for name in zipped.namelist() if name.endswith(".csv")]
        if len(csv_names) != 1:
            raise ValueError(f"expected one CSV in archive; found {len(csv_names)}")
        with zipped.open(csv_names[0]) as raw:
            frame = pl.read_csv(raw, infer_schema=False, try_parse_dates=False)
    rename = {key: value for key, value in ALIASES.items() if key in frame.columns}
    frame = frame.rename(rename)
    source_copies = [
        pl.col(canonical).alias(f"source_{source}")
        for source, canonical in rename.items()
        if source != canonical or source in {"timestamp_ms", "inclusion_delay_ms"}
    ]
    if source_copies:
        frame = frame.with_columns(source_copies)
    required = {"observed_at_ms", "tx_hash", "sender", "nonce", "inclusion_delay_ms"}
    missing = sorted(required - set(frame.columns))
    if missing:
        raise ValueError(f"unsupported Flashbots schema; missing columns: {', '.join(missing)}")
    frame = frame.with_columns(
        pl.col("observed_at_ms").cast(pl.Int64, strict=False),
        pl.col("inclusion_delay_ms").cast(pl.Int64, strict=False),
        pl.col("block_number").cast(pl.Int64, strict=False) if "block_number" in frame.columns else pl.lit(None, dtype=pl.Int64).alias("block_number"),
    ).with_columns(
        pl.when(pl.col("inclusion_delay_ms").is_null()).then(pl.lit("unknown"))
        .when(pl.col("inclusion_delay_ms") < 0).then(pl.lit("same_slot_ambiguous"))
        .otherwise(pl.lit("positive_slot_timestamp_delay")).alias("timing_quality"),
        pl.when(pl.col("inclusion_delay_ms").is_null()).then(pl.lit(None, dtype=pl.Int64))
        .when(pl.col("inclusion_delay_ms") < 0).then(pl.lit(0, dtype=pl.Int64))
        .otherwise(pl.col("inclusion_delay_ms")).alias("duration_lower_bound_ms"),
        pl.when(pl.col("block_number").is_not_null()).then(pl.lit("included"))
        .otherwise(pl.lit("unknown_outcome")).alias("outcome"),
        pl.lit("flashbots_mempool_dumpster").alias("outcome_provenance"),
    )
    source_rows = frame.height
    frame = frame.unique(subset=["tx_hash"], keep="first")
    if base_fee_snapshots is not None:
        frame = attach_known_base_fees(frame, base_fee_snapshots)
    frame = add_submission_features(frame)
    frame.write_parquet(output, compression="zstd", statistics=True)
    schema_json = json.dumps([(name, str(dtype)) for name, dtype in frame.schema.items()], separators=(",", ":"))
    result = {"path": str(output), "rows": frame.height, "columns": frame.columns,
            "schema_fingerprint": hashlib.sha256(schema_json.encode()).hexdigest(),
            "source_rows": source_rows, "duplicate_rows_removed": source_rows - frame.height,
            "negative_delay_rows": frame.filter(pl.col("timing_quality") == "same_slot_ambiguous").height,
            "unknown_outcome_rows": frame.filter(pl.col("outcome") == "unknown_outcome").height,
            "included_rows": frame.filter(pl.col("outcome") == "included").height}
    dataset_root = archive.parent.parent
    acquisition_manifest = dataset_root / "manifests" / "flashbots.json"
    manifest = json.loads(acquisition_manifest.read_text()) if acquisition_manifest.exists() else {
        "source": "Flashbots Mempool Dumpster", "records": []
    }
    current = next((item for item in manifest["records"] if item.get("file_name") == archive.name), None)
    if current is None:
        current = {"date": archive.name.removesuffix(".csv.zip"), "file_name": archive.name,
                   "local_path": str(archive), "source_url": None, "status": "imported",
                   "sha256": _checksum(archive)}
        manifest["records"].append(current)
    current.update({"row_count": result["rows"], "schema_fingerprint": result["schema_fingerprint"],
                    "validation_status": "valid", "processing_status": "normalized",
                    "normalized_path": str(output), "source_rows": result["source_rows"],
                    "duplicate_rows_removed": result["duplicate_rows_removed"],
                    "same_slot_ambiguous_rows": result["negative_delay_rows"],
                    "unknown_outcome_rows": result["unknown_outcome_rows"],
                    "included_rows": result["included_rows"]})
    manifest["records"].sort(key=lambda item: item["date"])
    acquisition_manifest.parent.mkdir(parents=True, exist_ok=True)
    acquisition_manifest.write_text(json.dumps(manifest, indent=2) + "\n")
    processed = [item for item in manifest["records"] if item.get("processing_status") == "normalized"]
    downloaded_dates = [item["date"] for item in processed]
    missing_days = sum(item.get("status") == "missing" for item in manifest["records"])
    totals = {
        "rows": sum(item.get("row_count", 0) for item in processed),
        "included_rows": sum(item.get("included_rows", 0) for item in processed),
        "unknown_outcome_rows": sum(item.get("unknown_outcome_rows", 0) for item in processed),
        "same_slot_ambiguous_rows": sum(item.get("same_slot_ambiguous_rows", 0) for item in processed),
    }
    coverage = {
        "status": "observations_available_model_unavailable",
        "source": "Flashbots Mempool Dumpster · Ethereum mainnet",
        "date": downloaded_dates[0] if len(downloaded_dates) == 1 else f"{downloaded_dates[0]} to {downloaded_dates[-1]}",
        "start_date": downloaded_dates[0], "end_date": downloaded_dates[-1],
        "available_days": len(processed), "requested_days": len(manifest["records"]),
        "missing_days": missing_days, **totals,
        "schema_fingerprint": result["schema_fingerprint"],
        "model_status": "unavailable",
        "limitation": "The acquired observations do not establish reliable observation cutoffs and a comparable right-censored risk set. Inclusion probabilities are therefore unavailable. Missing inclusion data remains unknown; negative slot timestamp delays are preserved as timing-ambiguous.",
    }
    coverage_file = dataset_root / "manifests" / "coverage.json"
    coverage_file.parent.mkdir(parents=True, exist_ok=True)
    coverage_file.write_text(json.dumps(coverage, indent=2) + "\n")
    result["coverage_manifest"] = str(coverage_file)
    result["coverage_days"] = len(processed)
    return result


def aggregate_inclusion_timing(data_dir: Path, output: Path | None = None) -> dict:
    """Create daily descriptive timing statistics for rows with inclusion metadata.

    Negative slot-timestamp delays are counted separately and excluded from the
    delay quantiles. This is not a survival estimate or a prediction dataset.
    """
    paths = sorted((data_dir / "normalized").glob("*.parquet"))
    if not paths:
        raise FileNotFoundError(f"no normalized Parquet partitions found under {data_dir / 'normalized'}")

    daily = []
    for path in paths:
        delay = pl.col("inclusion_delay_ms")
        summary = pl.scan_parquet(path).select(
            pl.len().alias("rows"),
            delay.is_null().sum().alias("unknown_delay_rows"),
            (delay < 0).fill_null(False).sum().alias("timing_ambiguous_rows"),
            (delay == 0).fill_null(False).sum().alias("zero_delay_rows"),
            (delay > 0).fill_null(False).sum().alias("positive_delay_rows"),
            delay.filter(delay >= 0).median().alias("nonnegative_p50_ms"),
            delay.filter(delay >= 0).quantile(0.9, interpolation="linear").alias("nonnegative_p90_ms"),
        ).collect().row(0, named=True)
        for key in ("nonnegative_p50_ms", "nonnegative_p90_ms"):
            value = summary[key]
            if value is not None and not math.isfinite(value):
                summary[key] = None
        daily.append({"date": path.stem, **summary})

    records = {
        "status": "descriptive_observed_inclusion_timing",
        "source": "Flashbots Mempool Dumpster · Ethereum mainnet",
        "time_basis": "published inclusion_delay_ms, relative to source observation and block slot timestamp",
        "selection": "Rows with inclusion metadata only; not an at-risk mempool cohort",
        "quantile_rule": "Negative delays are excluded as timing-ambiguous; quantiles use nonnegative delay values.",
        "model_status": "unavailable",
        "daily": daily,
        "totals": {
            "days": len(daily),
            "rows": sum(row["rows"] for row in daily),
            "unknown_delay_rows": sum(row["unknown_delay_rows"] for row in daily),
            "timing_ambiguous_rows": sum(row["timing_ambiguous_rows"] for row in daily),
            "zero_delay_rows": sum(row["zero_delay_rows"] for row in daily),
            "positive_delay_rows": sum(row["positive_delay_rows"] for row in daily),
        },
        "limitation": "Descriptive timing among transactions observed with inclusion metadata cannot estimate inclusion probability or pending transaction outcomes without a comparable right-censored risk set.",
    }
    target = output or data_dir / "aggregates" / "daily-inclusion-timing.json"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(records, indent=2, allow_nan=False) + "\n")
    return {"path": str(target), **records["totals"]}


def _checksum(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def inspect(path: Path):
    scan = pl.scan_parquet(path)
    return scan.select(pl.len().alias("rows"), pl.col("tx_hash").n_unique().alias("unique_hashes"),
                       pl.col("timing_quality").value_counts()).collect().to_dicts()
