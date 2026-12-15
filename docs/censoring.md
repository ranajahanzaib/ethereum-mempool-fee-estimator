# Censoring and lifecycle outcomes

The current schema adapter labels rows with an inclusion block as `included`; rows without inclusion metadata are `unknown_outcome`. Unknown does not mean dropped, evicted, or right-censored. A valid right-censor label requires a reliable observation cutoff and follow-up interval. Same sender/nonce is evidence of competition, not proof of cancellation. The [family export](replacement-families.md) records observed fee bumps separately from outcomes.

The acquired 180-day archive collection does not establish an ascertainable non-included risk set. Model training remains disabled until data with verified follow-up and observation cutoffs is available.
