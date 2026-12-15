import type { TimingDay } from "@blocksignal/contracts";
import { line, scaleLinear, scaleSymlog } from "d3";

export function timingPath(
  days: TimingDay[],
  key: "nonnegative_p50_ms" | "nonnegative_p90_ms",
  max: number,
): string {
  const x = scaleLinear().domain([0, Math.max(days.length - 1, 1)]).range([42, 724]);
  const y = scaleSymlog().constant(1000).domain([0, Math.max(max, 1)]).range([188, 28]);
  return line<TimingDay>()
    .defined((day) => day[key] != null && Number.isFinite(day[key]))
    .x((_, index) => x(index))
    .y((day) => y(day[key] ?? 0))(days) ?? "";
}

export function timingAxisSeconds(maxMs: number, tick: number): number {
  const scale = scaleSymlog().constant(1000).domain([0, Math.max(maxMs, 1)]).range([0, 3]);
  return Math.round(scale.invert(tick) / 1000);
}
