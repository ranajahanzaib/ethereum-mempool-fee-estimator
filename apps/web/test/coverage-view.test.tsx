import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CoverageView } from "../app/data/coverage-view";
import { PreferencesProvider } from "../app/preferences-provider";
import { parseCoverage } from "../lib/coverage";

const { windowValue } = vi.hoisted(() => ({ windowValue: { value: "all" } }));
vi.mock("../app/workspace-shell", () => ({ useWorkspaceWindow: () => ({ window: windowValue.value }) }));

describe("coverage view", () => {
  it("shows missing data honestly and lets users inspect a day", async () => {
    const data = parseCoverage({ records: [
      { date: "2025-01-01", status: "downloaded", processing_status: "normalized", row_count: 4 },
      { date: "2025-01-02", status: "missing" },
    ] }, null);
    const user = userEvent.setup();
    render(<PreferencesProvider><CoverageView data={data} /></PreferencesProvider>);
    expect(screen.getByText("Censoring rate").parentElement).toHaveTextContent("Unavailable");
    await user.click(screen.getAllByRole("button", { name: "2025-01-01: normalized" })[0]);
    expect(screen.getByLabelText("Partition date")).toHaveValue("2025-01-01");
    expect(screen.getByText("Partition quality is unavailable. Run the coverage quality build after normalization.")).toBeVisible();
  });

  it("filters dates to the selected window", () => {
    windowValue.value = "1";
    const data = parseCoverage({ records: [{ date: "2025-01-01" }, { date: "2025-01-02" }] }, null);
    render(<PreferencesProvider><CoverageView data={data} /></PreferencesProvider>);
    expect(screen.getByLabelText("Partition date").querySelectorAll("option")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /2025-01-01/ })).not.toBeInTheDocument();
    windowValue.value = "all";
  });

  it("renders an empty manifest", () => {
    windowValue.value = "1";
    const data = parseCoverage(null, null);
    render(<PreferencesProvider><CoverageView data={data} /></PreferencesProvider>);
    expect(screen.getByRole("status")).toHaveTextContent("Acquisition manifest is unavailable.");
    expect(screen.getByText("No coverage dates are available.")).toBeVisible();
    expect(screen.getByText("No partition manifest is available.")).toBeVisible();
    windowValue.value = "all";
  });
});
