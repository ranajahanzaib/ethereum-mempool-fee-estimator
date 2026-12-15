import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { parseCoverage } from "../apps/web/lib/coverage.ts";
import { defaultPreferences, parsePreferences, unitToWei, weiToUnit } from "../apps/web/lib/preferences.ts";

test("coverage fills missing days, tracks schemas and rejects unsafe URLs and stale quality", async () => {
  const root = new URL("./fixtures/transparency/manifests/", import.meta.url);
  const manifest = JSON.parse(await readFile(new URL("flashbots.json", root)));
  const quality = JSON.parse(await readFile(new URL("quality.json", root)));
  manifest.records[0].source_url = "javascript:alert(1)";
  quality.partitions["2024-01-03.parquet"].rows = 9;
  const data = parseCoverage(manifest, quality);
  assert.equal(data.partitions.length, 3);
  assert.equal(data.partitions[0].sourceUrl, null);
  assert.equal(data.partitions[1].status, "not recorded");
  assert.equal(data.partitions[2].schemaChanged, true);
  assert.equal(data.partitions[2].quality, null);
  assert.equal(data.partitions[0].quality.source_values["observer-a"], 2);
  assert.deepEqual(parseCoverage(null, null).partitions, []);
  assert.throws(() => parseCoverage({ records: [{date:"2000-01-01"},{date:"2020-01-01"}] }, null));
});

test("preferences validate stored values and preserve exact fee units", () => {
  assert.deepEqual(parsePreferences({ theme: "invalid", horizon: 7, baseFeeWei: "-1" }), defaultPreferences);
  assert.equal(parsePreferences({ theme: "light", reducedMotion: true }).theme, "light");
  for (const wei of ["0", "1", "1000000001", (2n ** 256n - 1n).toString()]) {
    assert.equal(unitToWei(weiToUnit(wei, "gwei"), "gwei"), wei);
  }
  assert.throws(() => unitToWei("1.0000000001", "gwei"));
  assert.throws(() => unitToWei((2n ** 256n).toString(), "wei"));
});
