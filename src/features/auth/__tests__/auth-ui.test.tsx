import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PrivacyModeProvider } from "@/components/shell/PrivacyModeContext";
import { ThemeProvider } from "@/components/shell/ThemeContext";
import { AuthAccessView } from "@/features/auth/components/AuthAccessView";
import { SecuritySettingsView } from "@/features/auth/components/SecuritySettingsView";

const pushMock = vi.fn();
const refreshMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, refresh: refreshMock }),
  usePathname: () => "/settings/security",
}));

describe("AuthAccessView & SecuritySettingsView UI (auth-access)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    pushMock.mockReset();
    refreshMock.mockReset();
  });

  it("renders invite-gated registration, surfaces 403 invite errors accessibly, and protects against double submit", async () => {
    const user = userEvent.setup();
    let resolveFetch!: (val: Response) => void;
    const pendingFetch = new Promise<Response>((res) => {
      resolveFetch = res;
    });
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockReturnValue(pendingFetch);

    render(
      <ThemeProvider initialTheme="dark">
        <AuthAccessView initialMode="register" inviteOnly={true} />
      </ThemeProvider>
    );

    expect(
      screen.getByRole("heading", { name: /Multi-broker clarity/i })
    ).toBeInTheDocument();
    expect(screen.getByText(/Invite Gate: Active/i)).toBeInTheDocument();

    await user.type(screen.getByLabelText(/Invite Code/i), "INV-EXPIRED-99");
    await user.type(screen.getByLabelText(/Display Name/i), "Alex Kowalski");
    await user.type(
      screen.getByLabelText(/Email Address/i),
      "investor@example.com"
    );
    await user.type(
      screen.getByLabelText(/Password \(min 12 chars\)/i),
      "StrongPassword123!"
    );

    const submitBtn = screen.getByRole("button", {
      name: /Create Account & Seed Starter Brokers/i,
    });
    await user.click(submitBtn);

    // Button disables immediately while request is in flight (double-submit guard)
    expect(submitBtn).toBeDisabled();
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    resolveFetch(
      new Response(
        JSON.stringify({
          type: "urn:portfolio:error:INVITE_INVALID",
          title: "Invite Code Rejected",
          status: 403,
          detail: "Code is invalid or already consumed.",
          code: "INVITE_INVALID",
          traceId: "t-1",
          errors: [
            {
              pointer: "/inviteCode",
              code: "INVITE_INVALID",
              message: "Invalid or already consumed invite code.",
            },
          ],
        }),
        { status: 403, headers: { "Content-Type": "application/problem+json" } }
      )
    );

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        /Invite Code Rejected/i
      );
    });
    const inviteInput = screen.getByLabelText(/Invite Code/i);
    expect(inviteInput).toHaveAttribute("aria-invalid", "true");
    expect(inviteInput).toHaveAttribute("aria-describedby", "reg-invite-error");
  });

  it("opens Change Password modal, dismisses on Escape, and restores focus", async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).includes("/api/auth/sessions")) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: [
              {
                id: "sess-1",
                expiresAt: "2026-12-18T16:40:00.000Z",
                ipAddress: "127.0.0.1",
                userAgent: "Vitest",
                createdAt: "2026-12-11T16:40:00.000Z",
                isCurrent: true,
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ ok: true, data: {} }), {
        status: 200,
      });
    });

    render(
      <ThemeProvider initialTheme="dark">
        <PrivacyModeProvider initialPrivacyMode={false} syncToServer={false}>
          <SecuritySettingsView
            initialBaseCurrency="PLN"
            userEmail="investor@example.com"
            userRole="USER"
          />
        </PrivacyModeProvider>
      </ThemeProvider>
    );

    await waitFor(() => {
      expect(screen.getByText(/Current Session/i)).toBeInTheDocument();
    });

    const openBtn = screen.getByRole("button", { name: /Change Password/i });
    await user.click(openBtn);

    expect(
      screen.getByRole("dialog", { name: /Update Account Password/i })
    ).toBeInTheDocument();

    await user.keyboard("{Escape}");

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: /Update Account Password/i })
      ).not.toBeInTheDocument();
    });
    expect(openBtn).toHaveFocus();
  });
});
