//! Decode signed EIP-2718 envelopes and recover their senders.

use alloy_consensus::{Transaction, TxEnvelope, transaction::SignerRecoverable};
use alloy_eips::eip2718::Decodable2718;
use ethereum_core::{Address, B256, FeeCaps, NonceFamily, ProtocolError, TransactionType, Wei};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum DecodeError {
    #[error("invalid or incomplete transaction envelope: {0}")]
    Envelope(String),
    #[error("sender recovery failed: {0}")]
    Signature(String),
    #[error(transparent)]
    Protocol(#[from] ProtocolError),
}

/// Fields signed by the sender. A missing chain ID denotes an unprotected legacy transaction.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DecodedTransaction {
    pub hash: B256,
    pub tx_type: TransactionType,
    pub chain_id: Option<u64>,
    pub sender: Address,
    pub recipient: Option<Address>,
    pub nonce: u64,
    pub gas_limit: u64,
    pub value: Wei,
    pub max_fee_per_gas: Wei,
    pub max_priority_fee_per_gas: Option<Wei>,
    pub max_fee_per_blob_gas: Option<Wei>,
    pub blob_versioned_hashes: Vec<B256>,
    pub input: Vec<u8>,
}

impl DecodedTransaction {
    pub fn nonce_family(&self) -> NonceFamily {
        NonceFamily {
            chain_id: self.chain_id,
            sender: self.sender,
            nonce: self.nonce,
        }
    }

    /// Return the payable execution tip, or None when the base fee exceeds the cap.
    pub fn effective_tip(&self, base_fee: Wei) -> Option<Wei> {
        let remaining = self.max_fee_per_gas.checked_sub(base_fee)?;
        Some(
            self.max_priority_fee_per_gas
                .map_or(remaining, |tip| tip.min(remaining)),
        )
    }
}

/// Decode exactly one signed transaction. Trailing bytes and unsupported types are rejected.
/// Blob sidecars, when present, are decoded by Alloy and do not change the transaction hash.
pub fn decode_transaction(bytes: &[u8]) -> Result<DecodedTransaction, DecodeError> {
    if let Some(&tag) = bytes.first()
        && tag < 0x80
        && !(1..=3).contains(&tag)
    {
        return Err(ProtocolError::UnsupportedTransactionType(tag).into());
    }
    let tx =
        TxEnvelope::decode_2718_exact(bytes).map_err(|e| DecodeError::Envelope(e.to_string()))?;
    let tx_type = match &tx {
        TxEnvelope::Legacy(_) => TransactionType::Legacy,
        TxEnvelope::Eip2930(_) => TransactionType::AccessList,
        TxEnvelope::Eip1559(_) => TransactionType::DynamicFee,
        TxEnvelope::Eip4844(_) => TransactionType::Blob,
        TxEnvelope::Eip7702(_) => return Err(ProtocolError::UnsupportedTransactionType(4).into()),
    };
    let sender = tx
        .recover_signer()
        .map_err(|e| DecodeError::Signature(e.to_string()))?;
    let max_fee_per_gas = Wei::from(tx.max_fee_per_gas());
    let max_priority_fee_per_gas = tx.max_priority_fee_per_gas().map(Wei::from);
    if let Some(priority) = max_priority_fee_per_gas {
        FeeCaps::new(max_fee_per_gas, priority)?;
    }
    Ok(DecodedTransaction {
        hash: *tx.hash(),
        tx_type,
        chain_id: tx.chain_id(),
        sender,
        recipient: tx.to(),
        nonce: tx.nonce(),
        gas_limit: tx.gas_limit(),
        value: Wei::new(tx.value()),
        max_fee_per_gas,
        max_priority_fee_per_gas,
        max_fee_per_blob_gas: tx.max_fee_per_blob_gas().map(Wei::from),
        blob_versioned_hashes: tx.blob_versioned_hashes().unwrap_or_default().to_vec(),
        input: tx.input().to_vec(),
    })
}
