import { z } from "zod";

const wei = z.string().regex(/^\d+$/);

export const feeRequestSchema = z.discriminatedUnion("tx_type", [
  z.object({ tx_type: z.literal("legacy"), base_fee_wei: wei, gas_price_wei: wei }),
  z.object({
    tx_type: z.enum(["dynamic", "blob"]),
    base_fee_wei: wei,
    max_fee_wei: wei,
    max_priority_fee_wei: wei,
  }),
]);

export const feeResponseSchema = z.object({
  eligible: z.boolean(),
  effective_priority_fee_wei: wei.nullable(),
  max_fee_wei: wei,
  estimated_execution_cost_wei: wei.nullable().optional(),
});

export const healthSchema = z.object({
  status: z.string(),
  model_status: z.string(),
  model_id: z.string().nullable().optional(),
});

export const coverageSchema = z.object({
  status: z.string().optional(),
  date: z.string().optional(),
  rows: z.number().optional(),
  available_days: z.number().optional(),
  requested_days: z.number().optional(),
  missing_days: z.number().optional(),
  included_rows: z.number().optional(),
  same_slot_ambiguous_rows: z.number().optional(),
  model_status: z.string().optional(),
  limitation: z.string().optional(),
});

export const timingDaySchema = z.object({
  date: z.string(),
  rows: z.number(),
  unknown_delay_rows: z.number(),
  timing_ambiguous_rows: z.number(),
  zero_delay_rows: z.number(),
  positive_delay_rows: z.number(),
  nonnegative_p50_ms: z.number().nullable(),
  nonnegative_p90_ms: z.number().nullable(),
});

export const timingSchema = z.object({
  status: z.string().optional(),
  time_basis: z.string().optional(),
  selection: z.string().optional(),
  quantile_rule: z.string().optional(),
  limitation: z.string().optional(),
  totals: z.object({
    days: z.number(),
    rows: z.number(),
    timing_ambiguous_rows: z.number(),
    zero_delay_rows: z.number(),
    positive_delay_rows: z.number(),
  }).optional(),
  daily: z.array(timingDaySchema).optional(),
});

export type FeeRequest = z.infer<typeof feeRequestSchema>;
export type FeeResponse = z.infer<typeof feeResponseSchema>;
export type TimingDay = z.infer<typeof timingDaySchema>;

export function formatWeiAsGwei(wei: string): string {
  const value = BigInt(wei);
  const fraction = (value % 1_000_000_000n).toString().padStart(9, "0").replace(/0+$/, "");
  return `${value / 1_000_000_000n}${fraction ? `.${fraction}` : ""}`;
}
