export const destinations = [
  { href: "/", label: "Overview", icon: "◈", key: "o" },
  { href: "/predict", label: "Inclusion predictor", icon: "⌁", key: "p" },
  { href: "/simulate", label: "Fee simulator", icon: "⇄", key: "f" },
  { href: "/mempool", label: "Mempool observatory", icon: "▥", key: "m" },
  { href: "/blocks", label: "Block forecast", icon: "▤", key: "b" },
  { href: "/transactions", label: "Transaction explorer", icon: "⌕", key: "t" },
  { href: "/replay", label: "Historical replay", icon: "◷", key: "r" },
  { href: "/models", label: "Model laboratory", icon: "⌘", key: "l" },
  { href: "/research", label: "Research", icon: "◇", key: "e" },
  { href: "/data", label: "Data coverage", icon: "▦", key: "d" },
  { href: "/methodology", label: "Methodology", icon: "ƒ", key: "h" },
  { href: "/settings", label: "Settings", icon: "⚙", key: "s" },
] as const;

export const timeWindows = ["all", "1", "7", "30", "90"] as const;
export type TimeWindow = typeof timeWindows[number];
export function isTimeWindow(value: unknown): value is TimeWindow {
  return typeof value === "string" && (timeWindows as readonly string[]).includes(value);
}
export function isTransactionHash(value: string): boolean {
  return /^0x[0-9a-fA-F]{64}$/.test(value);
}
export function destinationFor(path: string) {
  return destinations.find((item) => item.href === path || (item.href !== "/" && path.startsWith(item.href + "/"))) ?? destinations[0];
}

// Daily views are anchored to their latest recorded date, including historical datasets.
export function filterWindow<T extends { date: string }>(rows: T[], window: TimeWindow): T[] {
  if (window === "all" || rows.length === 0) return rows;
  const valid = rows.map((row) => Date.parse(row.date + "T00:00:00Z")).filter(Number.isFinite);
  if (!valid.length) return [];
  const latest = Math.max(...valid);
  const earliest = latest - (Number(window) - 1) * 86_400_000;
  return rows.filter((row) => {
    const day = Date.parse(row.date + "T00:00:00Z");
    return day >= earliest && day <= latest;
  });
}
