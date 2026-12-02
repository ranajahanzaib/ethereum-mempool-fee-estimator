# Feature engineering

The current normalizer maps source fields into a canonical daily schema and retains copies of renamed or cast source fields. No point-in-time block, sender-state, network congestion, nonce-family, or temporal features are generated yet.

Future predictors must be computed from information available at first observer timestamp. Historical joins must be backward-as-of joins, bounded to known information time. Block inclusion, later source sightings, realized future base fees, and eventual outcomes are labels or evaluation fields only; they cannot enter submission-time predictors.
