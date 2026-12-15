import {
  type FeeRequest,
  feeRequestSchema,
  feeResponseSchema,
  healthSchema,
} from "@blocksignal/contracts";
import type { z } from "zod";

export async function requestJson<T>(
  url: string,
  schema: z.ZodType<T>,
  init?: RequestInit,
  fetcher: typeof fetch = fetch,
): Promise<T> {
  const response = await fetcher(url, { cache: "no-store", ...init });
  if (!response.ok) {
    const message = await response.text();
    throw new Error(message.trim() || `Request failed (${response.status})`);
  }
  return schema.parse(await response.json());
}

export function createApiClient(baseUrl: string, fetcher: typeof fetch = fetch) {
  const base = baseUrl.replace(/\/+$/, "");
  return {
    health: () => requestJson(`${base}/health`, healthSchema, undefined, fetcher),
    calculateFees: (input: FeeRequest) => {
      const parsed = feeRequestSchema.safeParse(input);
      if (!parsed.success) throw new Error("Enter unsigned integer wei values.");
      return requestJson(
        `${base}/api/v1/fees/calculate`,
        feeResponseSchema,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(parsed.data),
        },
        fetcher,
      );
    },
  };
}
