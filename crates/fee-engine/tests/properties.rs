use fee_engine::{
    BaseFeeStep, BlobFeeParameters, CANCUN_BLOB_PARAMETERS, FeeError, GAS_PER_BLOB,
    PRAGUE_BLOB_PARAMETERS, U256, base_fee_scenario, blob_base_fee, dynamic_effective_priority_fee,
    gwei_to_wei, legacy_effective_priority_fee, next_base_fee, next_excess_blob_gas,
    quote_blob_fee, wei_to_gwei,
};
use proptest::prelude::*;

#[test]
fn exact_gwei_conversion_and_invalid_inputs() {
    for (wei, gwei) in [
        (0u64, "0"),
        (1, "0.000000001"),
        (1_000_000_001, "1.000000001"),
        (1_250_000_000, "1.25"),
        (10_000_000_000, "10"),
    ] {
        assert_eq!(wei_to_gwei(U256::from(wei)), gwei);
        assert_eq!(gwei_to_wei(gwei), Ok(U256::from(wei)));
    }
    for invalid in [
        "",
        "-1",
        "+1",
        ".1",
        "1.",
        "1e9",
        "1.2.3",
        "0.0000000001",
        " 1",
    ] {
        assert_eq!(gwei_to_wei(invalid), Err(FeeError::InvalidGwei));
    }
    assert_eq!(
        gwei_to_wei(&"9".repeat(100)),
        Err(FeeError::ArithmeticOverflow)
    );
    assert_eq!(gwei_to_wei(&wei_to_gwei(U256::MAX)), Ok(U256::MAX));
}

#[test]
fn blob_pricing_uses_separate_fork_parameters() {
    for params in [CANCUN_BLOB_PARAMETERS, PRAGUE_BLOB_PARAMETERS] {
        let fraction = params.base_fee_update_fraction;
        for (excess, expected) in [
            (0, 1),
            (fraction, 2),
            (2 * fraction, 7),
            (10 * fraction, 22026),
        ] {
            assert_eq!(blob_base_fee(excess, params), Ok(U256::from(expected)));
        }
        let quote = quote_blob_fee(2 * fraction, 2, U256::from(6), params).unwrap();
        assert_eq!(quote.blob_gas, 2 * GAS_PER_BLOB);
        assert_eq!(quote.base_fee_per_blob_gas, U256::from(7));
        assert_eq!(quote.blob_fee_wei, U256::from(14 * GAS_PER_BLOB));
        assert!(!quote.cap_sufficient);
        assert!(
            quote_blob_fee(2 * fraction, 2, U256::from(7), params)
                .unwrap()
                .cap_sufficient
        );
    }
    assert_ne!(
        blob_base_fee(
            CANCUN_BLOB_PARAMETERS.base_fee_update_fraction,
            CANCUN_BLOB_PARAMETERS
        ),
        blob_base_fee(
            CANCUN_BLOB_PARAMETERS.base_fee_update_fraction,
            PRAGUE_BLOB_PARAMETERS
        )
    );
}

#[test]
fn blob_boundaries_and_invalid_parameters() {
    let params = CANCUN_BLOB_PARAMETERS;
    assert_eq!(next_excess_blob_gas(0, 0, params), Ok(0));
    assert_eq!(
        next_excess_blob_gas(0, params.max_blob_gas, params),
        Ok(393_216)
    );
    assert_eq!(
        next_excess_blob_gas(0, 1, params),
        Err(FeeError::InvalidBlobGasUsed)
    );
    assert_eq!(
        next_excess_blob_gas(u64::MAX, params.max_blob_gas, params),
        Err(FeeError::ArithmeticOverflow)
    );
    assert_eq!(
        quote_blob_fee(0, 0, U256::ZERO, params),
        Err(FeeError::InvalidBlobCount)
    );
    assert_eq!(
        quote_blob_fee(0, 7, U256::ZERO, params),
        Err(FeeError::InvalidBlobCount)
    );
    assert_eq!(
        quote_blob_fee(0, u64::MAX, U256::ZERO, params),
        Err(FeeError::InvalidBlobCount)
    );
    let invalid = BlobFeeParameters {
        base_fee_update_fraction: 0,
        ..params
    };
    assert_eq!(
        blob_base_fee(0, invalid),
        Err(FeeError::InvalidBlobParameters)
    );
    assert_eq!(
        blob_base_fee(u64::MAX, params),
        Err(FeeError::ArithmeticOverflow)
    );
}

#[test]
fn scenarios_apply_each_assumption_and_propagate_errors() {
    let full = BaseFeeStep {
        gas_used: U256::from(20_000),
        gas_limit: U256::from(20_000),
    };
    let empty = BaseFeeStep {
        gas_used: U256::ZERO,
        ..full
    };
    assert_eq!(
        base_fee_scenario(U256::from(1000), &[full, full, empty]),
        Ok(vec![U256::from(1125), U256::from(1265), U256::from(1107)])
    );
    assert_eq!(base_fee_scenario(U256::from(1000), &[]), Ok(vec![]));
    let invalid = BaseFeeStep {
        gas_used: U256::from(20_001),
        ..full
    };
    assert_eq!(
        base_fee_scenario(U256::from(1000), &[full, invalid]),
        Err(FeeError::GasUsedExceedsGasLimit)
    );
}

proptest! {
    #[test]
    fn all_uint256_wei_round_trip(limbs in any::<[u64; 4]>()) {
        let wei = U256::from_limbs(limbs);
        prop_assert_eq!(gwei_to_wei(&wei_to_gwei(wei)), Ok(wei));
    }

    #[test]
    fn next_base_fee_matches_integer_reference(
        base in any::<u64>(), limit in 5_000u64..60_000_000, usage_bps in 0u64..=10_000
    ) {
        let used = u128::from(limit) * u128::from(usage_bps) / 10_000;
        let target = u128::from(limit / 2);
        let base128 = u128::from(base);
        let expected = if used > target {
            base128 + (base128 * (used - target) / target / 8).max(1)
        } else {
            base128 - base128 * (target - used) / target / 8
        };
        let result = next_base_fee(U256::from(base), U256::from(used), U256::from(limit)).unwrap();
        prop_assert_eq!(result, U256::from(expected));
    }

    #[test]
    fn execution_tip_respects_cap(base in any::<u64>(), cap in any::<u64>(), tip in any::<u64>()) {
        let result = dynamic_effective_priority_fee(U256::from(base), U256::from(cap), U256::from(tip));
        if tip > cap {
            prop_assert_eq!(result, Err(FeeError::PriorityFeeExceedsMaxFee));
        } else if cap < base {
            prop_assert_eq!(result, Ok(None));
        } else {
            prop_assert_eq!(result, Ok(Some(U256::from(tip.min(cap - base)))));
        }
        prop_assert_eq!(legacy_effective_priority_fee(U256::from(base), U256::from(cap)),
            cap.checked_sub(base).map(U256::from));
    }

    #[test]
    fn blob_fee_is_nondecreasing(excess in 0u64..100_000_000, increment in 0u64..1_000_000) {
        for params in [CANCUN_BLOB_PARAMETERS, PRAGUE_BLOB_PARAMETERS] {
            let before = blob_base_fee(excess, params).unwrap();
            let after = blob_base_fee(excess + increment, params).unwrap();
            prop_assert!(after >= before);
            prop_assert!(before >= U256::from(1));
        }
    }
}
