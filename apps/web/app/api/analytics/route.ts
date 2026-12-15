import { NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { filterWindow, isTimeWindow } from "../../../lib/workspace-navigation";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const file =
    process.env.BLOCKSIGNAL_TIMING_FILE ??
    path.resolve(
      process.cwd(),
      "../../datasets/aggregates/daily-inclusion-timing.json",
    );
  try {
    const data: unknown = JSON.parse(
      await readFile(/* turbopackIgnore: true */ file, "utf8"),
    );
    const params = new URL(request.url).searchParams;
    if (params.get("format") === "csv") {
      const daily = (data as { daily?: unknown }).daily;
      if (!Array.isArray(daily))
        return new Response("No daily timing rows are available.\n", {
          status: 404,
        });
      const window = params.get("window");
      const selected = isTimeWindow(window) ? filterWindow(daily as { date: string }[], window) : daily;
      const fields = [
        "date",
        "rows",
        "unknown_delay_rows",
        "timing_ambiguous_rows",
        "zero_delay_rows",
        "positive_delay_rows",
        "nonnegative_p50_ms",
        "nonnegative_p90_ms",
      ];
      const delimiter = params.get("delimiter") === ";" ? ";" : ",";
      const cell = (value: unknown) => {
        const text = value == null ? "" : String(value);
        return /[\r\n,;"]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
      };
      const csv =
        [
          ...(params.get("header") === "0" ? [] : [fields.join(delimiter)]),
          ...selected.map((row: Record<string, unknown>) =>
            fields.map((field) => cell(row[field])).join(delimiter),
          ),
        ].join("\r\n") + "\r\n";
      return new Response(csv, {
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition":
            "attachment; filename=blocksignal-daily-inclusion-timing.csv",
          "cache-control": "no-store",
        },
      });
    }
    return NextResponse.json(data, {
      headers: { "cache-control": "no-store" },
    });
  } catch {
    return NextResponse.json(
      { status: "unavailable", daily: [], model_status: "unavailable" },
      { headers: { "cache-control": "no-store" } },
    );
  }
}
