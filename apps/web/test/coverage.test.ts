import { describe, expect, it } from "vitest";
import { parseCoverage } from "../lib/coverage";

describe("coverage parsing", () => {
  it("reports missing manifests and invalid dates without inventing counts", () => {
    expect(parseCoverage(null, null).warnings).toContain("Acquisition manifest is unavailable.");
    const data = parseCoverage({ records: [
      { date: "2025-02-28", status: "downloaded", row_count: 2, source_url: "javascript:alert(1)" },
      { date: "2025-03-02", status: "missing" },
      { date: "2025-02-28" }, { date: "2025-02-30" },
    ] }, null);
    expect(data.partitions.map(p => p.date)).toEqual(["2025-02-28", "2025-03-01", "2025-03-02"]);
    expect(data.partitions[0].sourceUrl).toBeNull();
    expect(data.partitions[1].rows).toBeNull();
    expect(data.warnings).toContain("Invalid or duplicate dates were omitted.");
  });

  it("rejects mismatched quality snapshots and oversized ranges", () => {
    const data = parseCoverage({ records: [{ date: "2025-01-01", row_count: 3 }] },
      { version: 1, partitions: { "2025-01-01.parquet": { rows: 2, unique_hashes: 2, duplicate_hash_rows: 0 } } });
    expect(data.partitions[0].quality).toBeNull();
    expect(() => parseCoverage({ records: [{ date: "2000-01-01" }, { date: "2025-01-01" }] }, null)).toThrow();
  });
});
