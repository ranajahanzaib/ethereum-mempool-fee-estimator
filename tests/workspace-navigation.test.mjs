import assert from "node:assert/strict";
import test from "node:test";
import { destinationFor, destinations, filterWindow, isTimeWindow, isTransactionHash } from "../apps/web/lib/workspace-navigation.ts";

test("workspace destinations and shortcuts are unique", () => {
  assert.equal(destinations.length, 12);
  assert.equal(new Set(destinations.map((d) => d.href)).size, 12);
  assert.equal(new Set(destinations.map((d) => d.key)).size, 12);
  assert.equal(destinationFor("/transactions/0x123").href, "/transactions");
  assert.equal(destinationFor("/data").label, "Data coverage");
});

test("historical windows use UTC days relative to the latest observation", () => {
  const rows = [{date:"2024-01-01"}, {date:"2024-01-07"}, {date:"2024-01-08"}];
  assert.deepEqual(filterWindow(rows, "1"), [rows[2]]);
  assert.deepEqual(filterWindow(rows, "7"), [rows[1], rows[2]]);
  assert.deepEqual(filterWindow(rows, "all"), rows);
  assert.equal(isTimeWindow("7"), true);
  assert.equal(isTimeWindow("999"), false);
  assert.equal(isTransactionHash("0x" + "a".repeat(64)), true);
  assert.equal(isTransactionHash("0x123"), false);
});
