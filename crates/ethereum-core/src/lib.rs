//! Shared Ethereum protocol values used by decoding and analytics.

pub use alloy_primitives::{Address, B256, U256};
use std::{fmt, str::FromStr};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProtocolError {
    InvalidWei,
    Overflow,
    PriorityAboveMaxFee,
    UnsupportedTransactionType(u8),
}

impl fmt::Display for ProtocolError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidWei => f.write_str("wei must be an unsigned decimal integer"),
            Self::Overflow => f.write_str("wei exceeds the uint256 range"),
            Self::PriorityAboveMaxFee => f.write_str("priority fee exceeds the maximum fee"),
            Self::UnsupportedTransactionType(kind) => {
                write!(f, "unsupported transaction type {kind:#x}")
            }
        }
    }
}

impl std::error::Error for ProtocolError {}

/// An exact unsigned amount in wei. Arithmetic never wraps.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Wei(U256);

impl Wei {
    pub const ZERO: Self = Self(U256::ZERO);

    pub const fn new(value: U256) -> Self {
        Self(value)
    }
    pub const fn as_u256(self) -> U256 {
        self.0
    }

    pub fn checked_add(self, other: Self) -> Result<Self, ProtocolError> {
        self.0
            .checked_add(other.0)
            .map(Self)
            .ok_or(ProtocolError::Overflow)
    }

    pub fn checked_sub(self, other: Self) -> Option<Self> {
        self.0.checked_sub(other.0).map(Self)
    }
}

impl From<u128> for Wei {
    fn from(value: u128) -> Self {
        Self(U256::from(value))
    }
}

impl fmt::Display for Wei {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.0.fmt(f)
    }
}

impl FromStr for Wei {
    type Err = ProtocolError;

    fn from_str(value: &str) -> Result<Self, Self::Err> {
        if value.is_empty() || !value.bytes().all(|b| b.is_ascii_digit()) {
            return Err(ProtocolError::InvalidWei);
        }
        let mut amount = U256::ZERO;
        for digit in value.bytes() {
            amount = amount
                .checked_mul(U256::from(10))
                .and_then(|n| n.checked_add(U256::from(digit - b'0')))
                .ok_or(ProtocolError::Overflow)?;
        }
        Ok(Self(amount))
    }
}

/// Supported signed transaction envelopes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[repr(u8)]
pub enum TransactionType {
    Legacy = 0,
    AccessList = 1,
    DynamicFee = 2,
    Blob = 3,
}

impl TryFrom<u8> for TransactionType {
    type Error = ProtocolError;
    fn try_from(value: u8) -> Result<Self, Self::Error> {
        match value {
            0 => Ok(Self::Legacy),
            1 => Ok(Self::AccessList),
            2 => Ok(Self::DynamicFee),
            3 => Ok(Self::Blob),
            other => Err(ProtocolError::UnsupportedTransactionType(other)),
        }
    }
}

/// Replacement candidates share a chain, recovered sender and nonce.
/// Unprotected legacy transactions have no signed chain ID.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct NonceFamily {
    pub chain_id: Option<u64>,
    pub sender: Address,
    pub nonce: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FeeCaps {
    max_fee: Wei,
    priority_fee: Wei,
}

impl FeeCaps {
    pub fn new(max_fee: Wei, priority_fee: Wei) -> Result<Self, ProtocolError> {
        if priority_fee > max_fee {
            return Err(ProtocolError::PriorityAboveMaxFee);
        }
        Ok(Self {
            max_fee,
            priority_fee,
        })
    }

    pub fn max_fee(self) -> Wei {
        self.max_fee
    }
    pub fn priority_fee(self) -> Wei {
        self.priority_fee
    }

    /// None means the cap cannot cover the base fee.
    pub fn effective_tip(self, base_fee: Wei) -> Option<Wei> {
        self.max_fee
            .checked_sub(base_fee)
            .map(|remaining| remaining.min(self.priority_fee))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decimal_amounts_are_exact_and_checked() {
        let max = U256::MAX.to_string();
        assert_eq!(max.parse::<Wei>().unwrap().as_u256(), U256::MAX);
        assert_eq!(
            format!("{max}0").parse::<Wei>(),
            Err(ProtocolError::Overflow)
        );
        for invalid in ["", "-1", "1.0", "0x10", " 1"] {
            assert_eq!(invalid.parse::<Wei>(), Err(ProtocolError::InvalidWei));
        }
        assert_eq!(
            Wei::new(U256::MAX).checked_add(1u128.into()),
            Err(ProtocolError::Overflow)
        );
    }

    #[test]
    fn fee_caps_and_types_are_validated() {
        assert_eq!(
            FeeCaps::new(2u128.into(), 3u128.into()),
            Err(ProtocolError::PriorityAboveMaxFee)
        );
        let caps = FeeCaps::new(100u128.into(), 20u128.into()).unwrap();
        assert_eq!(caps.effective_tip(90u128.into()), Some(10u128.into()));
        assert_eq!(caps.effective_tip(101u128.into()), None);
        assert_eq!(
            TransactionType::try_from(4),
            Err(ProtocolError::UnsupportedTransactionType(4))
        );
    }
}
