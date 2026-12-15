import assert from "node:assert/strict";
import test from "node:test";
import { createApiClient, requestJson } from "../packages/api-client/src/index.ts";
import { resolveApiUrl } from "../packages/config/src/index.ts";
import { feeRequestSchema, formatWeiAsGwei, healthSchema } from "../packages/contracts/src/index.ts";
import { timingAxisSeconds, timingPath } from "../packages/visualization/src/index.ts";

test("fee contracts preserve exact integer amounts", () => {
  assert.equal(formatWeiAsGwei("1000000001"), "1.000000001");
  assert.equal(formatWeiAsGwei("0"), "0");
  assert.equal(feeRequestSchema.safeParse({ tx_type: "legacy", base_fee_wei: "-1", gas_price_wei: "2" }).success, false);
  assert.equal(resolveApiUrl("https://example.test/"), "https://example.test");
});

test("client validates requests and responses", async () => {
  let called = 0;
  const client = createApiClient("https://example.test/", async (url, init) => {
    called++;
    assert.equal(url, "https://example.test/api/v1/fees/calculate");
    assert.equal(JSON.parse(init.body).base_fee_wei, "10");
    return Response.json({ eligible: true, effective_priority_fee_wei: "2", max_fee_wei: "12" });
  });
  const result = await client.calculateFees({ tx_type: "legacy", base_fee_wei: "10", gas_price_wei: "12" });
  assert.equal(result.effective_priority_fee_wei, "2");
  await assert.rejects(async () => client.calculateFees({ tx_type: "legacy", base_fee_wei: "x", gas_price_wei: "12" }));
  assert.equal(called, 1);
  await assert.rejects(() => requestJson("/health", healthSchema, undefined, async () => Response.json({ status: 1 })));
  await assert.rejects(() => requestJson("/health", healthSchema, undefined, async () => new Response("unavailable", { status: 503 })), /unavailable/);
});

test("timing paths leave gaps for missing observations", () => {
  const days = [1000, null, 3000].map((value) => ({ nonnegative_p50_ms: value }));
  const path = timingPath(days, "nonnegative_p50_ms", 3000);
  assert.equal((path.match(/M/g) ?? []).length, 2);
  assert.equal(timingAxisSeconds(3000, 3), 3);
});
