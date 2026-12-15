import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";

type ObjectValue = Record<string, unknown>;
export type Quality = {
  rows: number; unique_hashes: number; duplicate_hash_rows: number;
  reported_blocks: number | null; negative_delays: number | null;
  missing_features: Record<string, number>; transaction_types: Record<string, number>; source_values: Record<string, number>;
};
export type Partition = {
  date: string; status: string; processing: string; validation: string;
  rows: number | null; duplicatesRemoved: number | null; included: number | null; unknown: number | null; ambiguous: number | null;
  sha256: string | null; schema: string | null; downloadedAt: string | null;
  sourceUrl: string | null; fileName: string | null; quality: Quality | null; schemaChanged: boolean;
};
export type CoverageData = {
  partitions: Partition[]; qualityGeneratedAt: string | null; warnings: string[]; source: string;
};

function object(value: unknown): ObjectValue {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as ObjectValue : {};
}
function string(value: unknown): string | null {
  return typeof value === "string" && value.length <= 2048 ? value : null;
}
function count(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}
function counts(value: unknown): Record<string, number> {
  return Object.fromEntries(Object.entries(object(value)).slice(0, 100).flatMap(([key, n]) =>
    key.length <= 200 && count(n) !== null ? [[key, n as number]] : []));
}
function date(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(value + "T00:00:00Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : null;
}
function url(value: unknown): string | null {
  try {
    const parsed = new URL(string(value) ?? "");
    return parsed.protocol === "https:" && !parsed.username && !parsed.password ? parsed.href : null;
  } catch { return null; }
}
function quality(value: unknown): Quality | null {
  const q = object(value);
  const rows = count(q.rows), unique = count(q.unique_hashes), duplicates = count(q.duplicate_hash_rows);
  if (rows === null || unique === null || duplicates === null || unique + duplicates > rows) return null;
  return { rows, unique_hashes: unique, duplicate_hash_rows: duplicates,
    reported_blocks: count(q.reported_blocks), negative_delays: count(q.negative_delays),
    missing_features: counts(q.missing_features), transaction_types: counts(q.transaction_types),
    source_values: counts(q.source_values) };
}

export function parseCoverage(manifest: unknown, qualityFile: unknown): CoverageData {
  const root = object(manifest), q = object(qualityFile);
  const warnings: string[] = [];
  if (!Array.isArray(root.records)) return { partitions: [], qualityGeneratedAt: null, warnings: ["Acquisition manifest is unavailable."], source: "Flashbots Mempool Dumpster" };
  if (root.records.length > 3660) throw new Error("Acquisition manifest exceeds the 3,660-record display limit.");
  const qualityPartitions = q.version === 1 ? object(q.partitions) : {};
  const byDate = new Map<string, Partition>();
  for (const raw of root.records) {
    const r = object(raw), day = date(r.date);
    if (!day || byDate.has(day)) { warnings.push("Invalid or duplicate dates were omitted."); continue; }
    const name = day + ".parquet";
    const fileName = string(r.file_name);
    byDate.set(day, {
      date: day, status: string(r.status) ?? "unknown", processing: string(r.processing_status) ?? "unknown",
      validation: string(r.validation_status) ?? "unknown", rows: count(r.row_count),
      duplicatesRemoved: count(r.duplicate_rows_removed), included: count(r.included_rows), unknown: count(r.unknown_outcome_rows), ambiguous: count(r.same_slot_ambiguous_rows),
      sha256: string(r.sha256), schema: string(r.schema_fingerprint), downloadedAt: string(r.downloaded_at),
      sourceUrl: url(r.source_url), fileName: fileName && /^[\w.-]+$/.test(fileName) ? fileName : null,
      quality: (() => { const result = quality(qualityPartitions[name]); return result && (count(r.row_count) === null || result.rows === r.row_count) ? result : null; })(), schemaChanged: false,
    });
  }
  const dates = [...byDate.keys()].sort();
  if (!dates.length) return { partitions: [], qualityGeneratedAt: string(q.generated_at), warnings, source: string(root.source) ?? "Flashbots Mempool Dumpster" };
  const start = Date.parse(dates[0] + "T00:00:00Z"), end = Date.parse(dates[dates.length - 1] + "T00:00:00Z");
  if ((end - start) / 86_400_000 > 3659) throw new Error("Date range exceeds the 3,660-day display limit.");
  const partitions: Partition[] = [];
  let previousSchema: string | null = null;
  for (let ms = start; ms <= end; ms += 86_400_000) {
    const day = new Date(ms).toISOString().slice(0, 10);
    const item = byDate.get(day) ?? { date: day, status: "not recorded", processing: "unknown", validation: "unknown",
      rows: null, duplicatesRemoved: null, included: null, unknown: null, ambiguous: null, sha256: null, schema: null,
      downloadedAt: null, sourceUrl: null, fileName: null, quality: null, schemaChanged: false };
    if (item.schema) { item.schemaChanged = previousSchema !== null && item.schema !== previousSchema; previousSchema = item.schema; }
    partitions.push(item);
  }
  return { partitions, qualityGeneratedAt: string(q.generated_at), warnings: [...new Set(warnings)], source: string(root.source) ?? "Flashbots Mempool Dumpster" };
}

async function readManifest(root: string, name: string): Promise<unknown> {
  const file = resolve(root, "manifests", name);
  try {
    if ((await stat(file)).size > 16 * 1024 * 1024) throw new Error("Manifest exceeds 16 MB");
    return JSON.parse(await readFile(/* turbopackIgnore: true */ file, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export async function loadCoverage(): Promise<CoverageData> {
  const root = process.env.BLOCKSIGNAL_DATA_DIR ?? resolve(process.cwd(), "../../datasets");
  try {
    const manifest = await readManifest(root, "flashbots.json");
    let qualityFile: unknown = null;
    const warnings: string[] = [];
    try { qualityFile = await readManifest(root, "quality.json"); }
    catch { warnings.push("Quality manifest could not be read."); }
    const result = parseCoverage(manifest, qualityFile);
    return { ...result, warnings: [...result.warnings, ...warnings] };
  } catch {
    return { partitions: [], qualityGeneratedAt: null, warnings: ["Dataset manifests could not be read or exceed display limits."], source: "Flashbots Mempool Dumpster" };
  }
}
