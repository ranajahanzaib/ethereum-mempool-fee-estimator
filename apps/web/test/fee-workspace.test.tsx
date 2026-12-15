import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FeeWorkspace } from "../app/fee-workspace";
import { PreferencesProvider } from "../app/preferences-provider";
import { preferenceKey } from "../lib/preferences";

const { calculateFees } = vi.hoisted(() => ({ calculateFees: vi.fn() }));
vi.mock("@blocksignal/api-client", () => ({ createApiClient: () => ({ calculateFees }) }));

function renderWorkspace() {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><PreferencesProvider><FeeWorkspace /></PreferencesProvider></QueryClientProvider>);
}

beforeEach(() => {
  localStorage.clear();
  calculateFees.mockReset();
});

describe("fee workspace", () => {
  it("submits exact converted fees and displays the response", async () => {
    localStorage.setItem(preferenceKey, JSON.stringify({ feeUnit: "gwei", horizon: 60 }));
    calculateFees.mockResolvedValue({ eligible: true, effective_priority_fee_wei: "1000000001" });
    const user = userEvent.setup();
    renderWorkspace();
    await waitFor(() => expect(screen.getByRole("button", { name: "60 SEC" })).toHaveAttribute("aria-pressed", "true"));
    await user.type(screen.getByPlaceholderText("Enter base fee in gwei"), "12.5");
    await user.type(screen.getByPlaceholderText("Fee cap in gwei"), "20");
    await user.type(screen.getByPlaceholderText("Tip cap in gwei"), "1.000000001");
    await user.click(screen.getByRole("button", { name: /check fee eligibility/i }));
    expect(await screen.findByRole("status")).toHaveTextContent("Fee eligible · 1.000000001 gwei effective priority fee");
    expect(calculateFees).toHaveBeenCalledWith(
      { tx_type: "dynamic", base_fee_wei: "12500000000", max_fee_wei: "20000000000", max_priority_fee_wei: "1000000001" },
      expect.anything(),
    );
  });

  it("shows validation and service errors without claiming a prediction", async () => {
    const user = userEvent.setup();
    renderWorkspace();
    await user.click(screen.getByRole("button", { name: /check fee eligibility/i }));
    expect(await screen.findByRole("status")).toHaveTextContent("Enter a nonnegative fee");
    expect(calculateFees).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Legacy" }));
    await user.type(screen.getByPlaceholderText("Enter base fee in wei"), "10");
    await user.type(screen.getByPlaceholderText("Gas price in wei"), "9");
    calculateFees.mockRejectedValue(new Error("Service unavailable"));
    await user.click(screen.getByRole("button", { name: /check fee eligibility/i }));
    expect(await screen.findByRole("status")).toHaveTextContent("Service unavailable");
    expect(screen.getByText("NO VALIDATED MODEL")).toBeVisible();
  });
});
