import React from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  PrivacyModeProvider,
  usePrivacyMode,
} from "@/components/shell/PrivacyModeContext";
import { MonetaryValue } from "@/components/ui/MonetaryValue";

function TestHarness() {
  const { isPrivacyMode, togglePrivacyMode } = usePrivacyMode();
  return (
    <div>
      <button
        type="button"
        onClick={togglePrivacyMode}
        aria-pressed={isPrivacyMode}
      >
        {isPrivacyMode ? "Privacy: Masked" : "Privacy: Off"}
      </button>
      <div data-testid="amount-box">
        <MonetaryValue amount="248 640,50" currency="PLN" />
      </div>
      <div data-testid="signed-box">
        <MonetaryValue amount="+40.00" currency="PLN" signed />
      </div>
      <div data-testid="pct-box">▲ +12.90%</div>
    </div>
  );
}

describe("MonetaryValue & PrivacyModeContext (AC-09)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it("renders full formatted currency amounts when privacy mode is off and masks DOM text to *** when toggled on", async () => {
    const user = userEvent.setup();
    render(
      <PrivacyModeProvider initialPrivacyMode={false} syncToServer={false}>
        <TestHarness />
      </PrivacyModeProvider>
    );

    expect(screen.getByTestId("amount-box")).toHaveTextContent("248 640,50 PLN");
    expect(screen.getByTestId("signed-box")).toHaveTextContent("+40.00 PLN");
    expect(screen.getByTestId("pct-box")).toHaveTextContent("▲ +12.90%");

    await user.click(screen.getByRole("button", { name: /Privacy: Off/i }));

    // DOM text must be masked to *** (never merely hidden via CSS)
    expect(screen.getByTestId("amount-box")).toHaveTextContent("*** PLN");
    expect(screen.getByTestId("amount-box").textContent).not.toContain(
      "248 640"
    );
    expect(screen.getByTestId("signed-box")).toHaveTextContent("+*** PLN");
    expect(screen.getByTestId("signed-box").textContent).not.toContain("40.00");
    expect(screen.getAllByLabelText("Hidden in privacy mode")).toHaveLength(2);
    // Percentage remains visible
    expect(screen.getByTestId("pct-box")).toHaveTextContent("▲ +12.90%");
    expect(window.localStorage.getItem("portfolio_privacy_mode")).toBe("true");
  });
});
