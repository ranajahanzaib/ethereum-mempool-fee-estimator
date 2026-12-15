# Observed same-nonce families

After normalization, run `blocksignal build-families --data-dir datasets` or
`make build-families`. The command writes
`datasets/processed/replacement-families.jsonl`. Use `--output PATH` to choose
another location. The summary reports input and skipped rows, exported families,
distinct competing transactions, and observed fee bumps.

Each JSON line describes a family keyed by chain ID, lowercase sender, and
nonce. Only families with at least two distinct transaction hashes are exported.
Numeric keys and fee amounts are exact decimal strings. Repeated hashes across
partitions are merged, retaining the earliest observed timestamp and its fee
fields. Positive inclusion block metadata is retained when available. The archive
uses zero for absent inclusion metadata, which is treated as unknown here. Conflicting block
numbers are flagged and the block number is withheld. Rows with missing or
invalid key fields or observation timestamps are skipped.

Members are ordered by first observation time, then hash for stable output.
A fee bump means that both execution fee caps are nondecreasing and at least
one increases relative to the preceding unambiguous observation. Legacy and
access-list transactions use gas price for both caps. Dynamic and blob
transactions use the execution fee cap and priority fee cap. Comparisons
require the same fee kind and both amounts. Equal timestamps do not establish
an order. A timestamp with multiple members cannot serve as the predecessor
for the next timestamp. Missing or incompatible fees also leave the comparison
unknown. The export does not compare blob fees or apply a particular node's
replacement admission rules.

Families describe competition visible in the supplied archives. A fee bump
does not establish that a node accepted a replacement. An included member
does not prove that another member was cancelled, evicted, or permanently
dropped. The export does not change transaction outcomes or infer censoring.

The command scans Parquet in batches and uses a temporary SQLite index beside
the output file to join observations across days. Allow substantial free disk
space for the index on large datasets. The temporary files are removed after
completion, and the output is replaced only after a successful export.
