pub use alloy_primitives::U512;
pub use ethereum_core::U256;
use ethereum_core::{FeeCaps, Wei};

#[derive(Debug, PartialEq, Eq)]
pub enum FeeError {
    PriorityFeeExceedsMaxFee,
    InvalidGasLimit,
    GasUsedExceedsGasLimit,
    ArithmeticOverflow,
    InvalidGwei,
    InvalidBlobParameters,
    InvalidBlobGasUsed,
    InvalidBlobCount,
}

/// Effective priority fee for a type-2 execution fee envelope.
/// `None` means the max fee is below the block base fee.
pub fn dynamic_effective_priority_fee(
    base_fee: U256,
    max_fee: U256,
    max_priority_fee: U256,
) -> Result<Option<U256>, FeeError> {
    let caps = FeeCaps::new(Wei::new(max_fee), Wei::new(max_priority_fee))
        .map_err(|_| FeeError::PriorityFeeExceedsMaxFee)?;
    Ok(caps.effective_tip(Wei::new(base_fee)).map(Wei::as_u256))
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

/// Formats wei as an exact decimal gwei amount, trimming fractional trailing zeros.
pub fn wei_to_gwei(wei: U256) -> String {
    let scale = U256::from(1_000_000_000);
    let whole = wei / scale;
    let fraction = (wei % scale).to::<u32>();
    if fraction == 0 {
        return whole.to_string();
    }
    let fraction = format!("{fraction:09}");
    format!("{whole}.{}", fraction.trim_end_matches('0'))
}

/// Parses a nonnegative decimal gwei amount with at most nine fractional digits.
pub fn gwei_to_wei(gwei: &str) -> Result<U256, FeeError> {
    let (whole, fraction) = match gwei.split_once('.') {
        Some((whole, fraction)) if !fraction.is_empty() && fraction.len() <= 9 => (whole, fraction),
        Some(_) => return Err(FeeError::InvalidGwei),
        None => (gwei, ""),
    };
    if whole.is_empty()
        || !whole
            .bytes()
            .chain(fraction.bytes())
            .all(|b| b.is_ascii_digit())
    {
        return Err(FeeError::InvalidGwei);
    }
    let mut value = U256::ZERO;
    for digit in whole
        .bytes()
        .chain(fraction.bytes())
        .chain(std::iter::repeat_n(b'0', 9 - fraction.len()))
    {
        value = value
            .checked_mul(U256::from(10))
            .and_then(|v| v.checked_add(U256::from(digit - b'0')))
            .ok_or(FeeError::ArithmeticOverflow)?;
    }
    Ok(value)
}

/// Historical EIP-4844 / EIP-7691 blob pricing parameters.
/// Select parameters for the block being priced.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BlobFeeParameters {
    pub target_blob_gas: u64,
    pub max_blob_gas: u64,
    pub base_fee_update_fraction: u64,
}

pub const GAS_PER_BLOB: u64 = 1 << 17;
pub const CANCUN_BLOB_PARAMETERS: BlobFeeParameters = BlobFeeParameters {
    target_blob_gas: 393_216,
    max_blob_gas: 786_432,
    base_fee_update_fraction: 3_338_477,
};
pub const PRAGUE_BLOB_PARAMETERS: BlobFeeParameters = BlobFeeParameters {
    target_blob_gas: 786_432,
    max_blob_gas: 1_179_648,
    base_fee_update_fraction: 5_007_716,
};

impl BlobFeeParameters {
    fn validate(self) -> Result<(), FeeError> {
        if self.target_blob_gas == 0
            || self.max_blob_gas < self.target_blob_gas
            || !self.target_blob_gas.is_multiple_of(GAS_PER_BLOB)
            || !self.max_blob_gas.is_multiple_of(GAS_PER_BLOB)
            || self.base_fee_update_fraction == 0
        {
            return Err(FeeError::InvalidBlobParameters);
        }
        Ok(())
    }
}

/// EIP-4844 excess blob gas for the child, using the child's target.
/// Validate the parent's maximum against its own fork parameters before calling.
pub fn next_excess_blob_gas(
    parent_excess_blob_gas: u64,
    parent_blob_gas_used: u64,
    parameters: BlobFeeParameters,
) -> Result<u64, FeeError> {
    parameters.validate()?;
    if !parent_blob_gas_used.is_multiple_of(GAS_PER_BLOB) {
        return Err(FeeError::InvalidBlobGasUsed);
    }
    let excess = (u128::from(parent_excess_blob_gas) + u128::from(parent_blob_gas_used))
        .saturating_sub(u128::from(parameters.target_blob_gas));
    u64::try_from(excess).map_err(|_| FeeError::ArithmeticOverflow)
}

/// EIP-4844 integer Taylor approximation for the blob base fee in wei per blob gas.
pub fn blob_base_fee(
    excess_blob_gas: u64,
    parameters: BlobFeeParameters,
) -> Result<U256, FeeError> {
    parameters.validate()?;
    let denominator = U512::from(parameters.base_fee_update_fraction);
    let numerator = U512::from(excess_blob_gas);
    let max_output = U512::from(U256::MAX) * denominator + (denominator - U512::from(1));
    let mut accumulator = denominator;
    let mut output = U512::ZERO;
    let mut i = 1u64;
    while accumulator != U512::ZERO {
        output = output
            .checked_add(accumulator)
            .ok_or(FeeError::ArithmeticOverflow)?;
        if output > max_output {
            return Err(FeeError::ArithmeticOverflow);
        }
        accumulator = accumulator
            .checked_mul(numerator)
            .ok_or(FeeError::ArithmeticOverflow)?
            / (denominator * U512::from(i));
        i = i.checked_add(1).ok_or(FeeError::ArithmeticOverflow)?;
    }
    let limbs = (output / denominator).into_limbs();
    Ok(U256::from_limbs([limbs[0], limbs[1], limbs[2], limbs[3]]))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BlobFeeQuote {
    pub blob_gas: u64,
    pub base_fee_per_blob_gas: U256,
    pub blob_fee_wei: U256,
    pub cap_sufficient: bool,
}

/// Quotes only the blob component. Execution fees are calculated separately.
pub fn quote_blob_fee(
    excess_blob_gas: u64,
    blob_count: u64,
    max_fee_per_blob_gas: U256,
    parameters: BlobFeeParameters,
) -> Result<BlobFeeQuote, FeeError> {
    parameters.validate()?;
    let blob_gas = blob_count
        .checked_mul(GAS_PER_BLOB)
        .filter(|gas| *gas > 0 && *gas <= parameters.max_blob_gas)
        .ok_or(FeeError::InvalidBlobCount)?;
    let base_fee_per_blob_gas = blob_base_fee(excess_blob_gas, parameters)?;
    let blob_fee_wei = base_fee_per_blob_gas
        .checked_mul(U256::from(blob_gas))
        .ok_or(FeeError::ArithmeticOverflow)?;
    Ok(BlobFeeQuote {
        blob_gas,
        base_fee_per_blob_gas,
        blob_fee_wei,
        cap_sufficient: max_fee_per_blob_gas >= base_fee_per_blob_gas,
    })
}

/// Assumed parent gas usage and limit for one conditional scenario step.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BaseFeeStep {
    pub gas_used: U256,
    pub gas_limit: U256,
}

/// Returns each child base fee under the supplied sequence of parent gas assumptions.
/// The initial base fee is excluded from the returned values.
pub fn base_fee_scenario(
    initial_base_fee: U256,
    steps: &[BaseFeeStep],
) -> Result<Vec<U256>, FeeError> {
    let mut current = initial_base_fee;
    let mut fees = Vec::with_capacity(steps.len());
    for step in steps {
        current = next_base_fee(current, step.gas_used, step.gas_limit)?;
        fees.push(current);
    }
    Ok(fees)
}
