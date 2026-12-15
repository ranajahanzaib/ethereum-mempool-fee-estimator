"""Submission-time features with an explicit input allowlist."""
from __future__ import annotations

import math

import polars as pl


def _spec(source, dtype, unit, transformation, missing, expected_range, availability="first observation"):
    return {
        "source": source, "dtype": dtype, "unit": unit, "transformation": transformation,
        "availability_time": availability, "missing_value_policy": missing,
        "expected_range": expected_range, "training_serving_compatibility": "Python reference; serving parity unverified",
    }


FEATURE_REGISTRY = {
    "transaction_type_category": _spec("tx_type", "string", "category", "Map supported transaction types", "unknown", "legacy, access_list, dynamic, blob, set_code, unknown"),
    "calldata_size_bytes": _spec("calldata_bytes", "uint64", "bytes", "Parse nonnegative size", "null", ">= 0"),
    "function_selector": _spec("selector, calldata_bytes, recipient, tx_type", "string", "hex", "Lowercase four-byte selector for calls with at least four bytes", "null", "0x followed by eight hex digits"),
    "is_contract_creation": _spec("recipient, tx_type", "boolean", "boolean", "Identify creation from absent recipient for supported creation types", "null when unavailable or unsupported", "true or false"),
    "is_blob_transaction": _spec("tx_type", "boolean", "boolean", "Identify type 3 among supported types", "null for unknown type", "true or false"),
    "fee_cap_headroom_wei": _spec("max_fee_wei or gas_price_wei, known_base_fee_wei, base_fee_available_at_ms", "string", "wei", "Execution fee cap minus known base fee, exact signed decimal", "null without valid fees and an available snapshot", "signed integer", "first observation; snapshot availability <= observation"),
    "fee_cap_to_base_fee_ratio": _spec("max_fee_wei or gas_price_wei, known_base_fee_wei, base_fee_available_at_ms", "float64", "ratio", "Execution fee cap divided by known base fee", "null without valid fees or with zero base fee", ">= 0", "first observation; snapshot availability <= observation"),
    "utc_hour": _spec("observed_at_ms", "int64", "hour", "UTC hour of observation", "null", "0..23"),
    "utc_day_of_week": _spec("observed_at_ms", "int64", "day", "UTC weekday with Monday as zero", "null", "0..6"),
    "utc_is_weekend": _spec("observed_at_ms", "boolean", "boolean", "UTC weekday is Saturday or Sunday", "null", "true or false"),
    "utc_hour_sin": _spec("observed_at_ms", "float64", "unitless", "sin(2π × UTC hour / 24)", "null", "-1..1"),
    "utc_hour_cos": _spec("observed_at_ms", "float64", "unitless", "cos(2π × UTC hour / 24)", "null", "-1..1"),
    "utc_day_of_week_sin": _spec("observed_at_ms", "float64", "unitless", "sin(2π × UTC weekday / 7)", "null", "-1..1"),
    "utc_day_of_week_cos": _spec("observed_at_ms", "float64", "unitless", "cos(2π × UTC weekday / 7)", "null", "-1..1"),
}

TYPES = {
    "0": "legacy", "1": "access_list", "2": "dynamic", "3": "blob", "4": "set_code",
    "0x0": "legacy", "0x1": "access_list", "0x2": "dynamic", "0x3": "blob", "0x4": "set_code",
}


def _wei(value) -> int | None:
    if value is None:
        return None
    try:
        text = str(value).strip()
        digits = text[2:] if text.lower().startswith("0x") else text
        alphabet = "0123456789abcdefABCDEF" if text.lower().startswith("0x") else "0123456789"
        if not digits or any(char not in alphabet for char in digits):
            return None
        number = int(text, 16 if text.lower().startswith("0x") else 10)
        return number if 0 <= number < 2**256 else None
    except ValueError:
        return None


def _fee_metrics(values: dict) -> dict:
    cap, base = _wei(values["cap"]), _wei(values["base"])
    if cap is None or base is None:
        return {"headroom": None, "ratio": None}
    return {"headroom": str(cap - base), "ratio": cap / base if base else None}


def add_submission_features(frame: pl.DataFrame) -> pl.DataFrame:
    """Derive features only from submission fields and an explicitly available fee snapshot."""
    if "observed_at_ms" not in frame.columns:
        raise ValueError("observed_at_ms is required for submission features")

    def column(name, dtype=pl.String):
        return pl.col(name).cast(dtype, strict=False) if name in frame.columns else pl.lit(None, dtype=dtype)

    tx_type = column("tx_type").str.strip_chars().str.to_lowercase()
    category = tx_type.replace_strict(TYPES, default="unknown", return_dtype=pl.String)
    recipient = column("recipient").str.strip_chars()
    creation = (
        pl.when(category.is_in(["legacy", "access_list", "dynamic", "blob", "set_code"]) & recipient.is_not_null() & (recipient != ""))
        .then(pl.lit(False))
        .when(category.is_in(["legacy", "access_list", "dynamic"]) & (recipient.is_null() | (recipient == "")))
        .then(pl.lit(True))
        .otherwise(pl.lit(None, dtype=pl.Boolean))
        if "recipient" in frame.columns else pl.lit(None, dtype=pl.Boolean)
    )
    size = column("calldata_bytes", pl.UInt64)
    selector = column("selector").str.strip_chars().str.to_lowercase()
    observed = column("observed_at_ms", pl.Int64)
    hour = (observed // 3_600_000) % 24
    weekday = ((observed // 86_400_000) + 3) % 7
    cap = (
        pl.when(category.is_in(["legacy", "access_list"])).then(column("gas_price_wei"))
        .when(category.is_in(["dynamic", "blob", "set_code"])).then(column("max_fee_wei"))
        .otherwise(pl.lit(None, dtype=pl.String))
    )
    available = column("base_fee_available_at_ms").cast(pl.Int64, strict=False)
    base = pl.when(available.is_not_null() & (available <= observed)).then(column("known_base_fee_wei")).otherwise(None)
    if {"known_base_fee_wei", "base_fee_available_at_ms"} <= set(frame.columns):
        metrics = pl.struct(cap.alias("cap"), base.alias("base")).map_elements(
            _fee_metrics, return_dtype=pl.Struct({"headroom": pl.String, "ratio": pl.Float64})
        )
        headroom, ratio = metrics.struct.field("headroom"), metrics.struct.field("ratio")
    else:
        headroom, ratio = pl.lit(None, dtype=pl.String), pl.lit(None, dtype=pl.Float64)

    return frame.with_columns(
        category.alias("transaction_type_category"),
        size.alias("calldata_size_bytes"),
        creation.alias("is_contract_creation"),
        pl.when(category == "unknown").then(pl.lit(None, dtype=pl.Boolean))
        .otherwise(category == "blob").alias("is_blob_transaction"),
        pl.when((creation == False) & (size >= 4) & selector.str.contains(r"^0x[0-9a-f]{8}$"))
        .then(selector).otherwise(None).alias("function_selector"),
        headroom.alias("fee_cap_headroom_wei"), ratio.alias("fee_cap_to_base_fee_ratio"),
        hour.alias("utc_hour"), weekday.alias("utc_day_of_week"),
        (weekday >= 5).alias("utc_is_weekend"),
        (hour * (2 * math.pi / 24)).sin().alias("utc_hour_sin"),
        (hour * (2 * math.pi / 24)).cos().alias("utc_hour_cos"),
        (weekday * (2 * math.pi / 7)).sin().alias("utc_day_of_week_sin"),
        (weekday * (2 * math.pi / 7)).cos().alias("utc_day_of_week_cos"),
    )


def attach_known_base_fees(frame: pl.DataFrame, snapshots: pl.DataFrame) -> pl.DataFrame:
    """Attach the latest snapshot known on the same chain at observation time."""
    required = {"chain_id", "known_base_fee_wei", "base_fee_available_at_ms"}
    if missing := required - set(snapshots.columns):
        raise ValueError(f"base-fee snapshots missing columns: {', '.join(sorted(missing))}")
    if not {"chain_id", "observed_at_ms"} <= set(frame.columns):
        raise ValueError("chain_id and observed_at_ms are required for base-fee snapshots")
    if "_feature_row" in frame.columns:
        raise ValueError("reserved column _feature_row already exists")
    right = snapshots.select(
        pl.col("chain_id").cast(pl.String).str.strip_chars().alias("_chain"),
        pl.col("base_fee_available_at_ms").cast(pl.String).cast(pl.Int64, strict=False),
        pl.col("known_base_fee_wei").cast(pl.String),
    )
    if right.filter(
        pl.col("_chain").is_null() | (pl.col("_chain") == "") |
        pl.col("base_fee_available_at_ms").is_null() | pl.col("known_base_fee_wei").is_null()
    ).height:
        raise ValueError("base-fee snapshots require chain, availability time and fee")
    if right.select(pl.struct("_chain", "base_fee_available_at_ms").is_duplicated().any()).item():
        raise ValueError("base-fee snapshots must be unique by chain and availability time")
    if not all(_wei(value) is not None for value in right["known_base_fee_wei"]):
        raise ValueError("base-fee snapshots contain invalid fees")
    left = frame.with_row_index("_feature_row")
    keys = left.select(
        "_feature_row", pl.col("chain_id").cast(pl.String).str.strip_chars().alias("_chain"),
        pl.col("observed_at_ms").cast(pl.Int64, strict=False).alias("_time"),
    ).filter(pl.col("_chain").is_not_null() & pl.col("_time").is_not_null()).sort("_time")
    if keys.is_empty() or right.is_empty():
        matched = pl.DataFrame(schema={
            "_feature_row": left.schema["_feature_row"], "known_base_fee_wei": pl.String,
            "base_fee_available_at_ms": pl.Int64,
        })
    else:
        matched = keys.join_asof(
            right.sort("base_fee_available_at_ms"), left_on="_time", right_on="base_fee_available_at_ms",
            by="_chain", strategy="backward", check_sortedness=False,
        ).select("_feature_row", "known_base_fee_wei", "base_fee_available_at_ms")
    existing = [name for name in ("known_base_fee_wei", "base_fee_available_at_ms") if name in left.columns]
    return left.drop(existing).join(matched, on="_feature_row", how="left").sort("_feature_row").drop("_feature_row")
