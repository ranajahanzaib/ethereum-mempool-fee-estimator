# Fee mechanics

The API uses unsigned integer wei strings. Legacy eligibility is
`gas_price >= base_fee`; effective priority fee is `gas_price - base_fee`.
Dynamic eligibility is `max_fee >= base_fee`; effective priority fee is
`min(max_priority_fee, max_fee - base_fee)`. An ineligible transaction has
no effective priority fee.

## Execution fee scenarios

The Rust `next_base_fee` function calculates the child base fee from a
post-London parent using [EIP-1559](https://eips.ethereum.org/EIPS/eip-1559).
`base_fee_scenario` applies that calculation to a sequence of assumed parent
gas usages and limits. Its results contain the child fees in order and exclude
the initial fee. Later steps depend on the supplied assumptions and are not
predictions of actual block utilization.

## Blob fees

The Rust `blob_base_fee` implements the integer exponential calculation from
[EIP-4844](https://eips.ethereum.org/EIPS/eip-4844). `quote_blob_fee` reports
the blob gas, base fee per blob gas, required blob fee in wei, and whether the
transaction's blob fee cap covers it. Execution fees remain separate. A quote
does not establish inclusion or actual execution gas usage.

The caller must select the applicable parameters for the block. Historical
Cancun and [Prague](https://eips.ethereum.org/EIPS/eip-7691) presets are
available. The library does not infer fork activation or implement later
changes to the excess-gas rule. `next_excess_blob_gas` implements the
EIP-4844 rule using the child's target. Validate the parent gas against the
parent's fork limit before calling it.

## Unit conversion

`wei_to_gwei` formats exact decimal gwei and `gwei_to_wei` parses
nonnegative decimal strings with up to nine fractional digits. Both operate
without floating-point arithmetic. Invalid input and values exceeding uint256
bounds return an error.
