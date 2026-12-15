import { describe, expect, it } from "vitest";
import { formatWeiAsGwei } from "@blocksignal/contracts";
import { defaultPreferences, parsePreferences, unitToWei, weiToUnit } from "../lib/preferences";
import { destinationFor, filterWindow, isTimeWindow, isTransactionHash } from "../lib/workspace-navigation";

describe("exact fee units", () => {
  it("converts without floating point loss", () => {
    for (const [input, wei] of [["0", "0"], ["1.000000001", "1000000001"], ["0.000000001", "1"], ["12345678901234567890.123456789", "12345678901234567890123456789"]]) {
      expect(unitToWei(input, "gwei")).toBe(wei);
      expect(unitToWei(weiToUnit(wei, "gwei"), "gwei")).toBe(wei);
      expect(formatWeiAsGwei(wei)).toBe(weiToUnit(wei, "gwei"));
      expect(unitToWei(wei, "wei")).toBe(wei);
    }
    expect(weiToUnit("", "gwei")).toBe("");
  });

  it("rejects invalid precision and out-of-range amounts", () => {
    for (const value of ["", "-1", "1e9", "1.0000000001", " 1", ".5"]) {
      expect(() => unitToWei(value, "gwei")).toThrow();
    }
    expect(() => unitToWei((2n ** 256n).toString(), "wei")).toThrow("uint256");
    expect(unitToWei((2n ** 256n - 1n).toString(), "wei")).toBe((2n ** 256n - 1n).toString());
  });
});

describe("preferences and navigation", () => {
  it("validates persisted settings field by field", () => {
    expect(parsePreferences(null)).toEqual(defaultPreferences);
    expect(parsePreferences({ theme: "light", horizon: 60, feeUnit: "invalid", baseFeeWei: "123", maxFeeWei: "-1", csvHeader: false, replaySpeed: 3 }))
      .toEqual({ ...defaultPreferences, theme: "light", horizon: 60, baseFeeWei: "123", csvHeader: false });
    expect(parsePreferences({ baseFeeWei: (2n ** 256n).toString() }).baseFeeWei).toBe("");
  });

  it("filters by calendar days anchored to the latest recorded date", () => {
    const rows = ["2025-01-01", "2025-01-03", "2025-01-09", "invalid"].map(date => ({ date }));
    expect(filterWindow(rows, "all")).toBe(rows);
    expect(filterWindow(rows, "7").map(r => r.date)).toEqual(["2025-01-03", "2025-01-09"]);
    expect(filterWindow(rows, "1")).toEqual([{ date: "2025-01-09" }]);
    expect(filterWindow([{ date: "invalid" }], "7")).toEqual([]);
    expect(filterWindow([], "7")).toEqual([]);
  });

  it("recognizes valid hashes, windows and nested destinations", () => {
    expect(isTransactionHash("0x" + "aB".repeat(32))).toBe(true);
    expect(isTransactionHash("0x123")).toBe(false);
    expect(isTimeWindow("7")).toBe(true);
    expect(isTimeWindow(7)).toBe(false);
    expect(destinationFor("/transactions/0x123").href).toBe("/transactions");
    expect(destinationFor("/unknown").href).toBe("/");
  });
});
