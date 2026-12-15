"""Build observed same-nonce families without inferring transaction outcomes."""
from __future__ import annotations

import json
import os
import sqlite3
from itertools import groupby
from pathlib import Path
from tempfile import TemporaryDirectory

import pyarrow.parquet as pq

REQUIRED = {"chain_id", "sender", "nonce", "tx_hash", "observed_at_ms"}
OPTIONAL = {"tx_type", "gas_price_wei", "max_fee_wei", "priority_fee_wei", "block_number"}


def _quantity(value) -> int | None:
    if value is None:
        return None
    try:
        text = str(value).strip()
        number = int(text, 16 if text.lower().startswith("0x") else 10)
        return number if number >= 0 else None
    except ValueError:
        return None


def _fees(row: dict) -> tuple[str | None, str | None, str | None]:
    tx_type = _quantity(row.get("tx_type"))
    if tx_type in (0, 1):
        price = _quantity(row.get("gas_price_wei"))
        return ("legacy", str(price), str(price)) if price is not None else (None, None, None)
    if tx_type in (2, 3, 4):
        cap = _quantity(row.get("max_fee_wei"))
        tip = _quantity(row.get("priority_fee_wei"))
        if cap is not None and tip is not None:
            return "dynamic", str(cap), str(tip)
    return None, None, None


def _record(row: dict) -> tuple | None:
    chain = _quantity(row.get("chain_id"))
    nonce = _quantity(row.get("nonce"))
    observed = _quantity(row.get("observed_at_ms"))
    sender = str(row.get("sender") or "").strip().lower()
    tx_hash = str(row.get("tx_hash") or "").strip().lower()
    if chain is None or nonce is None or observed is None or not sender or not tx_hash:
        return None
    if observed > 2**63 - 1:
        return None
    kind, cap, tip = _fees(row)
    # The archive uses zero for absent inclusion metadata.
    block = _quantity(row.get("block_number")) or None
    return str(chain), sender, str(nonce), tx_hash, observed, kind, cap, tip, (
        str(block) if block is not None else None
    )


UPSERT = """
INSERT INTO members VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
ON CONFLICT(chain_id, sender, nonce, tx_hash) DO UPDATE SET
    first_seen = min(members.first_seen, excluded.first_seen),
    fee_kind = CASE WHEN excluded.first_seen < members.first_seen THEN excluded.fee_kind ELSE members.fee_kind END,
    fee_cap = CASE WHEN excluded.first_seen < members.first_seen THEN excluded.fee_cap ELSE members.fee_cap END,
    fee_tip = CASE WHEN excluded.first_seen < members.first_seen THEN excluded.fee_tip ELSE members.fee_tip END,
    block_conflict = members.block_conflict OR
        (members.block_number IS NOT NULL AND excluded.block_number IS NOT NULL
         AND members.block_number != excluded.block_number),
    block_number = coalesce(members.block_number, excluded.block_number)
"""


def _write_family(destination, key: tuple, rows: list[tuple]) -> tuple[int, int]:
    """Compare each timestamp to the preceding unambiguous timestamp only."""
    members = []
    previous = None
    bumps = 0
    for _, group in groupby(rows, key=lambda row: row[1]):
        simultaneous = list(group)
        for tx_hash, seen, kind, cap, tip, block, conflict in simultaneous:
            bump = None
            predecessor = None
            if previous is not None and kind is not None and kind == previous[2]:
                predecessor = previous[0]
                old_cap, old_tip = int(previous[3]), int(previous[4])
                new_cap, new_tip = int(cap), int(tip)
                bump = new_cap >= old_cap and new_tip >= old_tip and (new_cap > old_cap or new_tip > old_tip)
                bumps += int(bump)
            members.append({
                "tx_hash": tx_hash, "first_observed_at_ms": seen,
                "fee_kind": kind, "execution_fee_cap_wei": cap, "priority_fee_cap_wei": tip,
                "included_block_number": None if conflict or block is None else int(block),
                "inclusion_metadata_conflict": bool(conflict),
                "compared_to_hash": predecessor, "observed_fee_bump": bump,
            })
        previous = simultaneous[0] if len(simultaneous) == 1 else None

    destination.write(json.dumps({
        "chain_id": key[0], "sender": key[1], "nonce": key[2],
        "observed_transaction_count": len(members), "observed_fee_bump_count": bumps,
        "members": members,
    }, separators=(",", ":")) + "\n")
    return len(members), bumps


def build_replacement_families(data_dir: Path, output: Path | None = None) -> dict:
    """Export competing families as JSONL, using a disk-backed index across partitions."""
    paths = sorted((data_dir / "normalized").glob("*.parquet"))
    if not paths:
        raise FileNotFoundError(f"no normalized Parquet partitions found under {data_dir / 'normalized'}")
    target = output or data_dir / "processed" / "replacement-families.jsonl"
    target.parent.mkdir(parents=True, exist_ok=True)
    summary = {"path": str(target), "partitions": len(paths), "input_rows": 0, "skipped_rows": 0,
               "families": 0, "competing_transactions": 0, "observed_fee_bumps": 0}
    with TemporaryDirectory(prefix=".families-", dir=target.parent) as scratch:
        temporary = Path(scratch)
        connection = sqlite3.connect(temporary / "index.sqlite")
        try:
            connection.execute("""CREATE TABLE members (
                chain_id TEXT NOT NULL, sender TEXT NOT NULL, nonce TEXT NOT NULL, tx_hash TEXT NOT NULL,
                first_seen INTEGER NOT NULL, fee_kind TEXT, fee_cap TEXT, fee_tip TEXT,
                block_number TEXT, block_conflict INTEGER NOT NULL,
                PRIMARY KEY (chain_id, sender, nonce, tx_hash)
            ) WITHOUT ROWID""")
            for path in paths:
                parquet = pq.ParquetFile(path)
                columns = set(parquet.schema_arrow.names)
                if missing := REQUIRED - columns:
                    raise ValueError(f"{path}: missing required columns: {', '.join(sorted(missing))}")
                for batch in parquet.iter_batches(batch_size=65536, columns=sorted(REQUIRED | (OPTIONAL & columns))):
                    records = []
                    for row in batch.to_pylist():
                        summary["input_rows"] += 1
                        record = _record(row)
                        if record is None:
                            summary["skipped_rows"] += 1
                        else:
                            records.append(record)
                    connection.executemany(UPSERT, records)
                    connection.commit()
            cursor = connection.execute("""
                SELECT chain_id, sender, nonce, tx_hash, first_seen, fee_kind, fee_cap, fee_tip,
                       block_number, block_conflict
                FROM members ORDER BY chain_id, sender, nonce, first_seen, tx_hash
            """)
            result_path = temporary / "families.jsonl"
            with result_path.open("w", encoding="utf-8") as destination:
                for key, group in groupby(cursor, key=lambda row: row[:3]):
                    rows = [row[3:] for row in group]
                    if len(rows) < 2:
                        continue
                    count, bumps = _write_family(destination, key, rows)
                    summary["families"] += 1
                    summary["competing_transactions"] += count
                    summary["observed_fee_bumps"] += bumps
            os.replace(result_path, target)
        finally:
            connection.close()
    return summary
