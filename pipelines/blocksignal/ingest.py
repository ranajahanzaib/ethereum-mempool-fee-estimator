"""Flashbots archive discovery and integrity-checked metadata downloads."""
from __future__ import annotations

import asyncio
import hashlib
import json
import re
import shutil
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urljoin

import httpx

BASE = "https://mempool-dumpster.flashbots.net/ethereum/mainnet/"
SIZE = re.compile(r"<td class=fs>([0-9.]+)\s+(B|KB|MB|GB)")


def days(start: date, end: date):
    current = start
    while current <= end:
        yield current
        current += timedelta(days=1)


async def discover(client: httpx.AsyncClient, day: date, indexes: dict[str, str | None], lock: asyncio.Lock):
    index = urljoin(BASE, day.strftime("%Y-%m") + "/index.html")
    month = day.strftime("%Y-%m")
    async with lock:
        if month not in indexes:
            response = await client.get(index)
            if response.status_code == 404:
                indexes[month] = None
            else:
                response.raise_for_status()
                indexes[month] = response.text
        page = indexes[month]
    if page is None:
        return None, None
    filename = day.isoformat() + ".csv.zip"
    position = page.find(filename)
    if position < 0:
        return None, None
    size_match = SIZE.search(page[position:position + 500])
    units = {"B": 1, "KB": 1024, "MB": 1024**2, "GB": 1024**3}
    size_bytes = int(float(size_match.group(1)) * units[size_match.group(2)]) if size_match else None
    return urljoin(index, filename), size_bytes


async def _download(client: httpx.AsyncClient, url: str, dest: Path, retries: int = 5):
    partial = dest.with_suffix(dest.suffix + ".part")
    for attempt in range(retries):
        try:
            headers = {}
            offset = partial.stat().st_size if partial.exists() else 0
            if offset:
                headers["Range"] = f"bytes={offset}-"
            async with client.stream("GET", url, headers=headers) as response:
                response.raise_for_status()
                append = offset and response.status_code == 206
                if offset and not append:
                    offset = 0
                mode = "ab" if append else "wb"
                with partial.open(mode) as file:
                    async for chunk in response.aiter_bytes(1024 * 1024):
                        file.write(chunk)
            if partial.stat().st_size == 0:
                raise ValueError("downloaded archive is empty")
            partial.replace(dest)
            print(f"Downloaded {dest.name} ({dest.stat().st_size:,} bytes)", flush=True)
            return
        except (httpx.HTTPError, OSError, ValueError):
            if attempt + 1 == retries:
                raise
            await asyncio.sleep(min(2**attempt, 30))


async def acquire(start: date, end: date, root: Path, concurrency: int = 3):
    root.mkdir(parents=True, exist_ok=True)
    timeout = httpx.Timeout(120, connect=30)
    limits = httpx.Limits(max_connections=concurrency, max_keepalive_connections=concurrency)
    async with httpx.AsyncClient(timeout=timeout, limits=limits, follow_redirects=True) as client:
        sem = asyncio.Semaphore(concurrency)
        discovery_sem = asyncio.Semaphore(min(concurrency, 6))
        indexes: dict[str, str | None] = {}
        index_lock = asyncio.Lock()

        async def find(day):
            async with discovery_sem:
                return await discover(client, day, indexes, index_lock)

        requested_days = list(days(start, end))
        available = await asyncio.gather(*(find(day) for day in requested_days))
        expected = sum(size or 0 for _, size in available)
        free = shutil.disk_usage(root).free
        print(f"Archive size estimate: {expected / 1024**3:.2f} GiB; free disk: {free / 1024**3:.2f} GiB", flush=True)
        if expected and free < expected * 1.05:
            raise OSError(f"insufficient disk space: estimated {expected:,} bytes, {free:,} bytes available")

        async def one(day: date, found):
            url, estimated_bytes = found
            if not url:
                return {"date": day.isoformat(), "status": "missing", "source_url": None}
            dest = root / f"{day.isoformat()}.csv.zip"
            if not dest.exists():
                async with sem:
                    await _download(client, url, dest)
            digest = hashlib.sha256()
            with dest.open("rb") as stream:
                for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                    digest.update(chunk)
            return {"date": day.isoformat(), "status": "downloaded", "source_url": url,
                    "file_name": dest.name, "local_path": str(dest), "file_size": dest.stat().st_size,
                    "estimated_size": estimated_bytes,
                    "sha256": digest.hexdigest(), "downloaded_at": datetime.now(timezone.utc).isoformat(),
                    "format": "csv.zip", "validation_status": "checksum_recorded_schema_pending"}

        records = await asyncio.gather(*(one(day, found) for day, found in zip(requested_days, available, strict=True)))
    manifest = root.parent / "manifests" / "flashbots.json"
    manifest.parent.mkdir(parents=True, exist_ok=True)
    existing = json.loads(manifest.read_text()) if manifest.exists() else {"source": "Flashbots Mempool Dumpster", "records": []}
    by_day = {item["date"]: item for item in existing["records"]}
    by_day.update({item["date"]: item for item in records})
    existing["records"] = sorted(by_day.values(), key=lambda item: item["date"])
    manifest.write_text(json.dumps(existing, indent=2) + "\n")
    return records
