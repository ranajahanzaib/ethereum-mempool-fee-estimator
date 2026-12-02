# Timestamp semantics

Flashbots `timestamp_ms` marks first observation by collection infrastructure. It is not generally the transaction's broadcast time. `inclusion_delay_ms` is calculated against the block's slot timestamp and can be negative when the block became visible after that timestamp.

The normalizer preserves the original delay. Negative values receive `same_slot_ambiguous` timing quality and a zero duration lower bound; they are not treated as exact zero-second outcomes. Positive values are slot-timestamp delays, not measured block-arrival latency. Predictions must be described as observer-relative and must account for this ambiguity.
