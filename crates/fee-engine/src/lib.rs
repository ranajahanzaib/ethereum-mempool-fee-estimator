pub use alloy_primitives::{U256, U512};

#[derive(Debug, PartialEq, Eq)]
pub enum FeeError {
    PriorityFeeExceedsMaxFee,
    InvalidGasLimit,
    GasUsedExceedsGasLimit,
    ArithmeticOverflow,
}

/// Effective priority fee for a type-2 execution fee envelope.
/// `None` means the max fee is below the block base fee.
pub fn dynamic_effective_priority_fee(
    base_fee: U256,
    max_fee: U256,
    max_priority_fee: U256,
) -> Result<Option<U256>, FeeError> {
    if max_priority_fee > max_fee {
        return Err(FeeError::PriorityFeeExceedsMaxFee);
    }
    if max_fee < base_fee {
        return Ok(None);
    }
    Ok(Some(max_priority_fee.min(max_fee - base_fee)))
}

/// Effective priority fee for a legacy transaction.
/// `None` means the gas price does not cover the block base fee.
pub fn legacy_effective_priority_fee(base_fee: U256, gas_price: U256) -> Option<U256> {
    gas_price.checked_sub(base_fee)
}

/// Protocol-determined base fee for the child of a post-London parent block.
/// The parent gas limit is the EIP-1559 limit; elasticity multiplier is two.
pub fn next_base_fee(
    parent_base_fee: U256,
    parent_gas_used: U256,
    parent_gas_limit: U256,
) -> Result<U256, FeeError> {
    if parent_gas_limit < U256::from(5_000) {
        return Err(FeeError::InvalidGasLimit);
    }
    if parent_gas_used > parent_gas_limit {
        return Err(FeeError::GasUsedExceedsGasLimit);
    }
    let target = parent_gas_limit / U256::from(2);
    if target.is_zero() || parent_gas_used == target {
        return if target.is_zero() {
            Err(FeeError::InvalidGasLimit)
        } else {
            Ok(parent_base_fee)
        };
    }
    let denominator = U256::from(8);
    if parent_gas_used > target {
        let delta_gas = parent_gas_used - target;
        let change = fee_change(parent_base_fee, delta_gas, target, denominator)?;
        parent_base_fee
            .checked_add(change.max(U256::from(1)))
            .ok_or(FeeError::ArithmeticOverflow)
    } else {
        let delta_gas = target - parent_gas_used;
        let change = fee_change(parent_base_fee, delta_gas, target, denominator)?;
        parent_base_fee
            .checked_sub(change)
            .ok_or(FeeError::ArithmeticOverflow)
    }
}

fn fee_change(
    base_fee: U256,
    gas_delta: U256,
    target: U256,
    denominator: U256,
) -> Result<U256, FeeError> {
    let change =
        U512::from(base_fee) * U512::from(gas_delta) / U512::from(target) / U512::from(denominator);
    let limbs = change.into_limbs();
    if limbs[4..].iter().any(|limb| *limb != 0) {
        return Err(FeeError::ArithmeticOverflow);
    }
    Ok(U256::from_limbs([limbs[0], limbs[1], limbs[2], limbs[3]]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dynamic_fee_tip_is_bounded_by_remaining_cap() {
        assert_eq!(
            dynamic_effective_priority_fee(U256::from(100), U256::from(105), U256::from(20)),
            Ok(Some(U256::from(5)))
        );
    }

    #[test]
    fn dynamic_fee_below_base_is_ineligible() {
        assert_eq!(
            dynamic_effective_priority_fee(U256::from(101), U256::from(100), U256::from(2)),
            Ok(None)
        );
    }

    #[test]
    fn priority_cap_cannot_exceed_max_fee_cap() {
        assert_eq!(
            dynamic_effective_priority_fee(U256::from(1), U256::from(2), U256::from(3)),
            Err(FeeError::PriorityFeeExceedsMaxFee)
        );
    }

    #[test]
    fn legacy_fee_subtracts_base_fee_exactly() {
        assert_eq!(
            legacy_effective_priority_fee(U256::from(100), U256::from(125)),
            Some(U256::from(25))
        );
    }

    #[test]
    fn base_fee_is_unchanged_at_target_gas() {
        assert_eq!(
            next_base_fee(U256::from(1000), U256::from(10_000), U256::from(20_000)),
            Ok(U256::from(1000))
        );
    }

    #[test]
    fn full_parent_block_raises_base_fee_by_one_eighth() {
        assert_eq!(
            next_base_fee(U256::from(1000), U256::from(20_000), U256::from(20_000)),
            Ok(U256::from(1125))
        );
    }

    #[test]
    fn empty_parent_block_decreases_base_fee_by_one_eighth() {
        assert_eq!(
            next_base_fee(U256::from(1000), U256::from(0), U256::from(20_000)),
            Ok(U256::from(875))
        );
    }
}
