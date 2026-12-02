# Fee mechanics

The API uses unsigned integer wei strings. Legacy eligibility is `gas_price >= base_fee`; effective priority fee is `gas_price - base_fee`. Dynamic eligibility is `max_fee >= base_fee`; effective priority fee is `min(max_priority_fee, max_fee - base_fee)`. An ineligible transaction has no effective priority fee.

These rules follow [EIP-1559](https://eips.ethereum.org/EIPS/eip-1559). The API calculates next-block base fee from parent gas usage using the protocol formula. It does not calculate execution cost (gas used by a transaction is unknown) or the separate EIP-4844 blob fee. It must not describe max gas budget as actual fee paid.
