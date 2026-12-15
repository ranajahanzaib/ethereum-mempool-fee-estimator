export type Preferences = {
  theme: "dark" | "light";
  feeUnit: "wei" | "gwei";
  timeDisplay: "utc" | "local";
  horizon: 12 | 30 | 60 | 120;
  transactionType: "dynamic" | "legacy";
  baseFeeWei: string;
  maxFeeWei: string;
  priorityFeeWei: string;
  gasPriceWei: string;
  chartDensity: "comfortable" | "compact";
  reducedMotion: boolean;
  datasetMode: "historical";
  replaySpeed: 1 | 2 | 4 | 8;
  replayStart: "earliest" | "latest";
  csvDelimiter: "," | ";";
  csvHeader: boolean;
};

export const defaultPreferences: Preferences = {
  theme: "dark", feeUnit: "wei", timeDisplay: "utc", horizon: 30,
  transactionType: "dynamic", baseFeeWei: "", maxFeeWei: "", priorityFeeWei: "", gasPriceWei: "",
  chartDensity: "comfortable", reducedMotion: false, datasetMode: "historical",
  replaySpeed: 1, replayStart: "latest", csvDelimiter: ",", csvHeader: true,
};

export const preferenceKey = "blocksignal.preferences.v1";

export function parsePreferences(value: unknown): Preferences {
  if (!value || typeof value !== "object") return { ...defaultPreferences };
  const input = value as Record<string, unknown>;
  const result = { ...defaultPreferences };
  const choices = {
    theme: ["dark", "light"], feeUnit: ["wei", "gwei"], timeDisplay: ["utc", "local"],
    horizon: [12, 30, 60, 120], transactionType: ["dynamic", "legacy"],
    chartDensity: ["comfortable", "compact"], datasetMode: ["historical"],
    replaySpeed: [1, 2, 4, 8], replayStart: ["earliest", "latest"], csvDelimiter: [",", ";"],
  };
  for (const key of Object.keys(choices) as (keyof typeof choices)[]) {
    if ((choices[key] as readonly unknown[]).includes(input[key])) {
      Object.assign(result, { [key]: input[key] });
    }
  }
  for (const key of ["baseFeeWei", "maxFeeWei", "priorityFeeWei", "gasPriceWei"] as const) {
    const item = input[key];
    if (typeof item === "string" && (item === "" || (/^\d{1,78}$/.test(item) && BigInt(item) < 2n ** 256n))) result[key] = item;
  }
  for (const key of ["reducedMotion", "csvHeader"] as const) {
    if (typeof input[key] === "boolean") result[key] = input[key];
  }
  return result;
}

export function weiToUnit(wei: string, unit: Preferences["feeUnit"]): string {
  if (!wei || unit === "wei") return wei;
  const value = BigInt(wei);
  const fraction = (value % 1_000_000_000n).toString().padStart(9, "0").replace(/0+$/, "");
  return `${value / 1_000_000_000n}${fraction ? "." + fraction : ""}`;
}

export function unitToWei(value: string, unit: Preferences["feeUnit"]): string {
  const match = (unit === "wei" ? /^(\d{1,78})$/ : /^(\d{1,69})(?:\.(\d{1,9}))?$/).exec(value);
  if (!match) throw new Error("Enter a nonnegative fee with valid precision.");
  const amount = unit === "wei" ? BigInt(match[1]) : BigInt(match[1]) * 1_000_000_000n + BigInt((match[2] ?? "").padEnd(9, "0"));
  if (amount >= 2n ** 256n) throw new Error("Fee exceeds the uint256 limit.");
  return amount.toString();
}
