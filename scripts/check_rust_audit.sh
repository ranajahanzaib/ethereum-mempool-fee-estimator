#!/usr/bin/env bash
set -euo pipefail

# The lockfile includes crypto-bigint through an optional Alloy signing dependency.
# Reject the affected version if any workspace feature or target activates it.
tree=$(mktemp)
trap 'rm -f "$tree"' EXIT
cargo tree --locked --workspace --all-features --target all --prefix none > "$tree"
if grep -Eq '^crypto-bigint v0\.5\.5([[:space:]]|$)' "$tree"; then
  echo "The affected crypto-bigint version is active. Upgrade it before auditing." >&2
  exit 1
fi
cargo audit --ignore RUSTSEC-2026-0387 "$@"
