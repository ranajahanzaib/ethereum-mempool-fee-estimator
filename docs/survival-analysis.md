# Survival analysis

The intended target is observer-relative inclusion latency. An included transaction contributes an event only when its timing basis is adequately ascertained. Transactions without inclusion records remain unknown until an observation cutoff and follow-up policy support right-censoring. Replacements and nonce invalidation are competing outcomes only when canonical transaction evidence establishes them.

Kaplan–Meier and competing-risk estimators require an explicit at-risk cohort, entry time, event time, censoring time, and follow-up provenance. The acquired 180-day slice does not provide that cohort: every row has inclusion metadata, with no comparable non-included or right-censored observations. No survival curve is fit.
