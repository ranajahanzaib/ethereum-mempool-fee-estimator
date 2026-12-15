from __future__ import annotations

import argparse
import asyncio
import json
import sys
from datetime import date, timedelta
from pathlib import Path
from zipfile import BadZipFile, ZipFile

import hashlib

from duckdb import Error as DuckDBError
import polars as pl

from .analytics import RESOLUTIONS, AnalyticsStore, benchmark_analytics, build_analytics
from .coverage_quality import build_coverage_quality
from .features import FEATURE_REGISTRY
from .families import build_replacement_families
from .ingest import acquire
from .process import aggregate_inclusion_timing, normalize


def main():
    parser = argparse.ArgumentParser(prog="blocksignal", description="Flashbots dataset acquisition and processing")
    commands = parser.add_subparsers(dest="command", required=True)
    download = commands.add_parser("download", help="discover and download daily metadata archives")
    download.add_argument("--start", type=date.fromisoformat)
    download.add_argument("--end", type=date.fromisoformat)
    download.add_argument("--profile", choices=["quickstart", "standard", "research"], default="quickstart")
    download.add_argument("--data-dir", type=Path, default=Path("datasets"))
    download.add_argument("--concurrency", type=int, default=3)
    normalize_cmd = commands.add_parser("normalize", help="normalize a downloaded daily CSV archive")
    normalize_cmd.add_argument("archive", type=Path)
    normalize_cmd.add_argument("--output", type=Path)
    normalize_cmd.add_argument("--base-fee-snapshots", type=Path)
    validate = commands.add_parser("validate", help="check archive checksums, ZIP integrity, and source headers")
    validate.add_argument("--data-dir", type=Path, default=Path("datasets"))
    normalize_all = commands.add_parser("normalize-all", help="normalize all downloaded daily metadata archives")
    normalize_all.add_argument("--data-dir", type=Path, default=Path("datasets"))
    normalize_all.add_argument("--base-fee-snapshots", type=Path)
    quality = commands.add_parser("build-coverage-quality", help="summarize normalized partitions for the coverage page")
    quality.add_argument("--data-dir", type=Path, default=Path("datasets"))
    commands.add_parser("feature-registry", help="print submission feature definitions as JSON")
    aggregate = commands.add_parser("aggregate-timing", help="compute daily descriptive inclusion-delay aggregates")
    aggregate.add_argument("--data-dir", type=Path, default=Path("datasets"))
    aggregate.add_argument("--output", type=Path)
    build = commands.add_parser("build-duckdb", help="build indexed multi-resolution analytical storage")
    build.add_argument("--data-dir", type=Path, default=Path("datasets"))
    build.add_argument("--output", type=Path)
    build.add_argument("--replace", action="store_true")
    build.add_argument("--threads", type=int, default=4)
    build.add_argument("--memory-limit", default="4GB")
    for name in ("query-analytics", "benchmark-analytics"):
        query = commands.add_parser(name)
        query.add_argument("--directory", type=Path, default=Path("datasets/analytics"))
        query.add_argument("--resolution", choices=RESOLUTIONS, required=True)
        query.add_argument("--start", type=int, required=True)
        query.add_argument("--end", type=int, required=True)
        query.add_argument("--chain-id")
        query.add_argument("--limit", type=int, default=1000)
        if name == "benchmark-analytics":
            query.add_argument("--iterations", type=int, default=20)
    families = commands.add_parser("build-families", help="export observed same-nonce competition and fee bumps")
    families.add_argument("--data-dir", type=Path, default=Path("datasets"))
    families.add_argument("--output", type=Path)
    train = commands.add_parser("train-baseline", help="train only when censoring-aware labels are available")
    train.add_argument("--data-dir", type=Path, default=Path("datasets"))
    args = parser.parse_args()
    if args.command == "download":
        today = date.today() - timedelta(days=1)
        days = {"quickstart": 1, "standard": 30, "research": 180}[args.profile]
        end = args.end or today
        start = args.start or (end - timedelta(days=days - 1))
        if start > end or args.concurrency < 1:
            parser.error("start must be on or before end and concurrency must be positive")
        results = asyncio.run(acquire(start, end, args.data_dir / "raw", args.concurrency))
        print(json.dumps({"requested": [start.isoformat(), end.isoformat()], "results": results}, indent=2))
    elif args.command == "normalize":
        output = args.output or Path("datasets/normalized") / (args.archive.stem.removesuffix(".csv") + ".parquet")
        snapshots = pl.read_parquet(args.base_fee_snapshots) if args.base_fee_snapshots else None
        print(json.dumps(normalize(args.archive, output, snapshots), indent=2))
    elif args.command == "normalize-all":
        archives = sorted((args.data_dir / "raw").glob("*.csv.zip"))
        if not archives:
            parser.error(f"no daily CSV archives found under {args.data_dir / 'raw'}")
        snapshots = pl.read_parquet(args.base_fee_snapshots) if args.base_fee_snapshots else None
        for archive in archives:
            output = args.data_dir / "normalized" / (archive.name.removesuffix(".csv.zip") + ".parquet")
            print(json.dumps(normalize(archive, output, snapshots), indent=2))
    elif args.command == "build-coverage-quality":
        try:
            print(json.dumps(build_coverage_quality(args.data_dir), indent=2))
        except (FileNotFoundError, ValueError) as error:
            parser.error(str(error))
    elif args.command == "feature-registry":
        print(json.dumps(FEATURE_REGISTRY, indent=2))
    elif args.command == "aggregate-timing":
        try:
            print(json.dumps(aggregate_inclusion_timing(args.data_dir, args.output), indent=2))
        except FileNotFoundError as error:
            parser.error(str(error))
    elif args.command == "build-duckdb":
        try:
            print(json.dumps(build_analytics(args.data_dir, args.output, replace=args.replace,
                                             threads=args.threads, memory_limit=args.memory_limit,
                                             progress=lambda message: print(message, file=sys.stderr, flush=True)), indent=2))
        except (FileNotFoundError, FileExistsError, ValueError, DuckDBError) as error:
            parser.error(str(error))
    elif args.command in ("query-analytics", "benchmark-analytics"):
        try:
            if args.command == "query-analytics":
                with AnalyticsStore(args.directory) as store:
                    result = store.query(args.resolution, args.start, args.end, chain_id=args.chain_id, limit=args.limit)
            else:
                result = benchmark_analytics(args.directory, args.resolution, args.start, args.end,
                                             chain_id=args.chain_id, limit=args.limit, iterations=args.iterations)
            print(json.dumps(result, indent=2, default=str))
        except (FileNotFoundError, ValueError, DuckDBError) as error:
            parser.error(str(error))
    elif args.command == "build-families":
        try:
            print(json.dumps(build_replacement_families(args.data_dir, args.output), indent=2))
        except (FileNotFoundError, ValueError) as error:
            parser.error(str(error))
    elif args.command == "validate":
        archives = sorted((args.data_dir / "raw").glob("*.csv.zip"))
        if not archives:
            parser.error(f"no daily CSV archives found under {args.data_dir / 'raw'}")
        manifest_path = args.data_dir / "manifests" / "flashbots.json"
        manifest = json.loads(manifest_path.read_text()) if manifest_path.exists() else {"records": []}
        manifest_by_name = {item.get("file_name"): item for item in manifest["records"]}
        for archive in archives:
            try:
                with ZipFile(archive) as zipped:
                    corrupt = zipped.testzip()
                    if corrupt:
                        raise ValueError(f"corrupt member {corrupt}")
                    csv_names = [name for name in zipped.namelist() if name.endswith(".csv")]
                    if len(csv_names) != 1:
                        raise ValueError(f"expected one CSV member, found {len(csv_names)}")
                    with zipped.open(csv_names[0]) as source:
                        header = source.readline().decode("utf-8-sig").strip().split(",")
                    required = {"timestamp_ms", "hash", "from", "nonce", "inclusion_delay_ms"}
                    missing = sorted(required - set(header))
                    if missing:
                        raise ValueError(f"missing required source fields: {missing}")
                digest = hashlib.sha256()
                with archive.open("rb") as source:
                    for chunk in iter(lambda: source.read(1024 * 1024), b""):
                        digest.update(chunk)
                actual_hash = digest.hexdigest()
                record = manifest_by_name.get(archive.name)
                if record and record.get("sha256") != actual_hash:
                    raise ValueError("SHA-256 does not match acquisition manifest")
                if record:
                    record["validation_status"] = "valid"
                    record["validated_sha256"] = actual_hash
                print(json.dumps({"file": str(archive), "status": "valid", "sha256": actual_hash, "columns": header}))
            except (BadZipFile, UnicodeDecodeError, OSError, ValueError) as error:
                parser.error(f"{archive}: {error}")
        if manifest_path.exists():
            manifest_path.write_text(json.dumps(manifest, indent=2) + "\n")
    else:
        print("No baseline trained. Available archive rows have inclusion records but do not establish a comparable right-censored risk set or competing outcomes. A probability model would be selection-biased. Supply data with verified follow-up and observation cutoffs before training.")
        raise SystemExit(2)


if __name__ == "__main__":
    main()
