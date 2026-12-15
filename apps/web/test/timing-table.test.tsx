import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { TimingTable } from "../app/timing-table";

describe("timing table", () => {
  it("sorts and pages through daily observations", async () => {
    const rows = Array.from({ length: 12 }, (_, i) => ({
      date: `2025-01-${String(i + 1).padStart(2, "0")}`, rows: i + 1,
      unknown_delay_rows: 0, timing_ambiguous_rows: 0, zero_delay_rows: 0, positive_delay_rows: i + 1,
      nonnegative_p50_ms: null, nonnegative_p90_ms: null,
    }));
    const user = userEvent.setup();
    render(<TimingTable rows={rows} />);
    expect(screen.getByText("Page 1 of 2")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Page 2 of 2")).toBeVisible();
    expect(screen.getByText("2025-01-12")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Previous" }));
    await user.click(screen.getByRole("button", { name: /UTC date/ }));
    await user.click(screen.getByRole("button", { name: /UTC date/ }));
    const header = screen.getByRole("columnheader", { name: /UTC date/ });
    expect(header).toHaveAttribute("aria-sort", "descending");
    expect(within(screen.getAllByRole("row")[1]).getByText("2025-01-12")).toBeVisible();
  });

  it("explains an empty result", () => {
    render(<TimingTable rows={[]} />);
    expect(screen.getByRole("status")).toHaveTextContent("No timing rows available.");
  });
});
