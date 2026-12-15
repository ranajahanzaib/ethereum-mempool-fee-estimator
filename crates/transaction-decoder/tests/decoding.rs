use alloy_consensus::{SignableTransaction, TxEip1559, TxEip2930, TxEip4844, TxEnvelope, TxLegacy};
use alloy_eips::eip2718::Encodable2718;
use alloy_primitives::{Address, B256, Signature, U256};
use ethereum_core::{ProtocolError, TransactionType, Wei};
use secp256k1::{Message, Secp256k1, SecretKey};
use transaction_decoder::{DecodeError, decode_transaction};

fn sign<T: SignableTransaction<Signature>>(tx: T) -> alloy_consensus::Signed<T> {
    let secret = SecretKey::from_byte_array([1u8; 32]).unwrap();
    let message = Message::from_digest(tx.signature_hash().0);
    let signature = Secp256k1::new().sign_ecdsa_recoverable(message, &secret);
    let (recovery, compact) = signature.serialize_compact();
    let signature = Signature::from_scalars_and_parity(
        B256::from_slice(&compact[..32]),
        B256::from_slice(&compact[32..]),
        i32::from(recovery) != 0,
    );
    tx.into_signed(signature)
}

#[test]
fn decodes_all_supported_envelopes_and_recovers_the_same_sender() {
    let recipient = Address::repeat_byte(0x22);
    let legacy = TxLegacy {
        chain_id: Some(1),
        nonce: 7,
        gas_limit: 21_000,
        gas_price: 100,
        to: recipient.into(),
        value: U256::from(5),
        ..Default::default()
    };
    let access = TxEip2930 {
        chain_id: 1,
        nonce: 7,
        gas_limit: 21_000,
        gas_price: 100,
        to: recipient.into(),
        ..Default::default()
    };
    let dynamic = TxEip1559 {
        chain_id: 1,
        nonce: 7,
        gas_limit: 21_000,
        max_fee_per_gas: 100,
        max_priority_fee_per_gas: 20,
        to: recipient.into(),
        ..Default::default()
    };
    let blob = TxEip4844 {
        chain_id: 1,
        nonce: 7,
        gas_limit: 21_000,
        max_fee_per_gas: 100,
        max_priority_fee_per_gas: 20,
        max_fee_per_blob_gas: 3,
        to: recipient,
        blob_versioned_hashes: vec![B256::repeat_byte(1)],
        ..Default::default()
    };
    let envelopes: Vec<TxEnvelope> = vec![
        sign(legacy).into(),
        sign(access).into(),
        sign(dynamic).into(),
        sign(blob).into(),
    ];
    let mut family = None;
    for (envelope, kind) in envelopes.iter().zip([
        TransactionType::Legacy,
        TransactionType::AccessList,
        TransactionType::DynamicFee,
        TransactionType::Blob,
    ]) {
        let mut raw = Vec::new();
        envelope.encode_2718(&mut raw);
        let decoded = decode_transaction(&raw).unwrap();
        assert_eq!(decoded.tx_type, kind);
        assert_eq!(decoded.hash, *envelope.hash());
        assert_eq!(decoded.recipient, Some(recipient));
        assert_eq!(decoded.chain_id, Some(1));
        assert_eq!(decoded.nonce, 7);
        assert_eq!(decoded.effective_tip(90u128.into()), Some(10u128.into()));
        assert_eq!(decoded.effective_tip(101u128.into()), None);
        if let Some(expected) = family {
            assert_eq!(decoded.nonce_family(), expected);
        }
        family = Some(decoded.nonce_family());
        if kind == TransactionType::Blob {
            assert_eq!(decoded.max_fee_per_blob_gas, Some(Wei::from(3)));
            assert_eq!(decoded.blob_versioned_hashes, vec![B256::repeat_byte(1)]);
        }
        raw.push(0);
        assert!(decode_transaction(&raw).is_err());
    }
}

#[test]
fn rejects_malformed_and_unsupported_transactions() {
    assert!(matches!(
        decode_transaction(&[4, 0xc0]),
        Err(DecodeError::Protocol(
            ProtocolError::UnsupportedTransactionType(4)
        ))
    ));
    for raw in [&[][..], &[0xc0][..], &[2, 0xc0][..], &[0xff][..]] {
        assert!(decode_transaction(raw).is_err());
    }
}

#[test]
fn distinguishes_unprotected_legacy_and_invalid_fee_caps() {
    let legacy = sign(TxLegacy {
        chain_id: None,
        ..Default::default()
    });
    let envelope: TxEnvelope = legacy.into();
    let mut raw = Vec::new();
    envelope.encode_2718(&mut raw);
    assert_eq!(decode_transaction(&raw).unwrap().chain_id, None);

    let invalid = sign(TxEip1559 {
        max_fee_per_gas: 1,
        max_priority_fee_per_gas: 2,
        ..Default::default()
    });
    let envelope: TxEnvelope = invalid.into();
    raw.clear();
    envelope.encode_2718(&mut raw);
    assert!(matches!(
        decode_transaction(&raw),
        Err(DecodeError::Protocol(ProtocolError::PriorityAboveMaxFee))
    ));
}

#[test]
fn nonce_families_separate_chains_and_nonces() {
    let base = TxLegacy {
        chain_id: Some(1),
        nonce: 7,
        ..Default::default()
    };
    let family = |tx| {
        let envelope: TxEnvelope = sign(tx).into();
        let mut raw = Vec::new();
        envelope.encode_2718(&mut raw);
        decode_transaction(&raw).unwrap().nonce_family()
    };
    let original = family(base.clone());
    assert_ne!(
        original,
        family(TxLegacy {
            chain_id: Some(2),
            ..base.clone()
        })
    );
    assert_ne!(original, family(TxLegacy { nonce: 8, ..base }));
}
