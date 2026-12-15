import math

import polars as pl
import pytest

from blocksignal.features import FEATURE_REGISTRY, add_submission_features, attach_known_base_fees


def row(**overrides):
    return {
        "chain_id": "1", "observed_at_ms": 0, "tx_type": "2", "recipient": "0x1234",
        "calldata_bytes": "8", "selector": "0xABCD1234", "max_fee_wei": "100",
        "priority_fee_wei": "5", "gas_price_wei": "90", **overrides,
    }


def test_submission_features_and_registry():
    frame = pl.DataFrame([
        row(known_base_fee_wei="80", base_fee_available_at_ms=0),
        row(observed_at_ms=5 * 86_400_000 + 12 * 3_600_000, tx_type="3"),
        row(tx_type="99", recipient=None, calldata_bytes=None),
        row(tx_type="0", recipient=None, calldata_bytes="0"),
    ])
    result = add_submission_features(frame)
    assert set(FEATURE_REGISTRY) <= set(result.columns)
    first, tuesday, unknown, creation = result.to_dicts()
    assert first["transaction_type_category"] == "dynamic"
    assert first["function_selector"] == "0xabcd1234"
    assert first["fee_cap_headroom_wei"] == "20"
    assert first["fee_cap_to_base_fee_ratio"] == 1.25
    assert (first["utc_hour"], first["utc_day_of_week"], first["utc_is_weekend"]) == (0, 3, False)
    assert (tuesday["utc_hour"], tuesday["utc_day_of_week"], tuesday["utc_is_weekend"]) == (12, 1, False)
    assert math.isclose(tuesday["utc_hour_cos"], -1)
    assert tuesday["is_blob_transaction"] is True
    assert unknown["transaction_type_category"] == "unknown"
    assert unknown["is_blob_transaction"] is None
    assert unknown["is_contract_creation"] is None
    assert creation["is_contract_creation"] is True
    assert creation["function_selector"] is None


def test_weekend_and_exact_fee_arithmetic():
    cap = 2**200 + 5
    result = add_submission_features(pl.DataFrame([
        row(observed_at_ms=2 * 86_400_000, max_fee_wei=str(cap),
            known_base_fee_wei=str(cap + 7), base_fee_available_at_ms=1),
        row(tx_type="0", gas_price_wei="90", known_base_fee_wei="0", base_fee_available_at_ms=0),
    ])).to_dicts()
    assert result[0]["utc_is_weekend"] is True
    assert result[0]["fee_cap_headroom_wei"] == "-7"
    assert result[1]["fee_cap_headroom_wei"] == "90"
    assert result[1]["fee_cap_to_base_fee_ratio"] is None


def test_future_outcomes_and_future_fee_snapshots_cannot_leak():
    original = row(known_base_fee_wei="80", base_fee_available_at_ms=1,
                   block_number=12, block_timestamp_ms=300, inclusion_delay_ms=5,
                   outcome="included", sources="early", gas_used="21000")
    changed = {**original, "known_base_fee_wei": "999999", "block_number": 999,
               "block_timestamp_ms": 900, "inclusion_delay_ms": -100, "outcome": "unknown",
               "sources": "later", "gas_used": "90000", "future_nonce": 99}
    a = add_submission_features(pl.DataFrame([original])).select(list(FEATURE_REGISTRY))
    b = add_submission_features(pl.DataFrame([changed])).select(list(FEATURE_REGISTRY))
    assert a.equals(b)
    assert a["fee_cap_headroom_wei"][0] is None


def test_backward_join_is_chain_scoped_and_never_uses_future_snapshots():
    frame = pl.DataFrame([
        row(observed_at_ms=20), row(observed_at_ms=9), row(chain_id="2", observed_at_ms=20),
        row(observed_at_ms=10), row(observed_at_ms=None),
    ])
    snapshots = pl.DataFrame({
        "chain_id": ["1", "1", "2"], "known_base_fee_wei": ["50", "70", "30"],
        "base_fee_available_at_ms": [10, 21, 19],
    })
    joined = attach_known_base_fees(frame, snapshots)
    assert joined["known_base_fee_wei"].to_list() == ["50", None, "30", "50", None]
    assert add_submission_features(joined)["fee_cap_headroom_wei"].to_list() == ["50", None, "70", "50", None]


def test_invalid_and_duplicate_snapshots_are_rejected():
    frame = pl.DataFrame([row()])
    duplicate = pl.DataFrame({"chain_id": ["1", "1"], "known_base_fee_wei": ["1", "2"],
                             "base_fee_available_at_ms": [0, 0]})
    with pytest.raises(ValueError, match="unique"):
        attach_known_base_fees(frame, duplicate)
    with pytest.raises(ValueError, match="invalid fees"):
        attach_known_base_fees(frame, duplicate.head(1).with_columns(pl.lit("-1").alias("known_base_fee_wei")))
    with pytest.raises(ValueError, match="missing columns"):
        attach_known_base_fees(frame, pl.DataFrame({"chain_id": ["1"]}))


def test_missing_fields_are_unknown():
    result = add_submission_features(pl.DataFrame({"observed_at_ms": [None]})).to_dicts()[0]
    assert result["transaction_type_category"] == "unknown"
    assert result["is_contract_creation"] is None
    assert result["function_selector"] is None
    assert result["utc_hour"] is None


def test_fractional_snapshot_availability_is_rejected():
    snapshots = pl.DataFrame({"chain_id": ["1"], "known_base_fee_wei": ["1"],
                              "base_fee_available_at_ms": [0.5]})
    with pytest.raises(ValueError, match="availability time"):
        attach_known_base_fees(pl.DataFrame([row()]), snapshots)
