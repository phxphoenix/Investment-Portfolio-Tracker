import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminConsoleClient } from "@/features/admin/components/AdminConsoleClient";

const ADMIN_ID = "99999999-9999-4999-8999-999999999999";
const INVESTOR_ID = "11111111-1111-4111-8111-111111111111";

const mockDataHealth = {
  activeDistinctTickers: 42,
  totalCatalogInstruments: 120,
  freshQuotesCount: 41,
  staleQuotesCount: 1,
  staleTickers: [
    {
      instrumentId: "inst-btc",
      ticker: "BTC-USD",
      mic: "CRYPTO",
      lastAsOf: "2026-12-09T10:00:00.000Z",
    },
  ],
  latestFxAsOf: "2026-12-11T14:30:00.000Z",
  providers: [
    {
      provider: "yahoo_finance,crypto_composite,nbp_table_a",
      jobType: "FULL",
      lastStatus: "PARTIAL",
      lastRunAt: "2026-12-11T14:30:00.000Z",
      fetchedCount: 41,
      failedCount: 1,
    },
  ],
  recentJobs: [
    {
      id: "job-1",
      jobType: "FULL",
      provider: "yahoo_finance,crypto_composite,nbp_table_a",
      status: "PARTIAL",
      fetchedCount: 41,
      failedCount: 1,
      errorSummary: "1 fetch failure(s): BTC-USD (429)",
      failedTickers: [
        { instrumentId: "inst-btc", symbol: "BTC-USD", reason: "429" },
      ],
      triggeredBy: "cron",
      startedAt: "2026-12-11T14:29:00.000Z",
      finishedAt: "2026-12-11T14:30:00.000Z",
    },
  ],
};

const mockInstruments = [
  {
    id: "inst-1",
    isin: "IE00BK5BQT80",
    ticker: "VWCE.DE",
    mic: "XETR",
    name: "Vanguard FTSE All-World UCITS ETF",
    assetClass: "ETF",
    listingCountry: "DE",
    exposureRegion: "Global",
    currency: "EUR",
    providerSymbolMap: {},
    isActive: true,
    verified: true,
    createdAt: "2026-11-01T10:00:00.000Z",
    updatedAt: "2026-11-01T10:00:00.000Z",
  },
];

const mockUsers = [
  {
    id: ADMIN_ID,
    email: "admin@example.com",
    name: "Platform Admin",
    role: "ADMIN",
    status: "ACTIVE",
    tier: "PRO",
    planTier: "PRO",
    createdAt: "2026-10-01T08:00:00.000Z",
  },
  {
    id: INVESTOR_ID,
    email: "investor@example.com",
    name: "Investor One",
    role: "USER",
    status: "ACTIVE",
    tier: "FREE",
    planTier: "FREE",
    createdAt: "2026-11-02T10:15:00.000Z",
  },
];

const mockInvites = [
  {
    id: "inv-1",
    codePrefix: "INV-2026",
    maxUses: 1,
    usedCount: 0,
    status: "ACTIVE",
    expiresAt: "2026-12-31T23:59:59.000Z",
    revokedAt: null,
    consumedAt: null,
    note: "Beta wave 1",
    createdAt: "2026-12-10T12:00:00.000Z",
  },
];

const mockAuditLogs = {
  items: [
    {
      id: "log-1",
      adminUserId: ADMIN_ID,
      adminEmail: "admin@example.com",
      action: "INVITE_CREATED",
      targetType: "invite_code",
      targetId: "inv-1",
      metadata: { codePrefix: "INV-2026" },
      correlationId: "trace-1",
      createdAt: "2026-12-11T16:20:04.000Z",
    },
  ],
  total: 1,
  limit: 30,
  offset: 0,
  hasMore: false,
};

describe("AdminConsoleClient (admin-console UI)", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";

      if (url.startsWith("/api/admin/data-health/sync") && method === "POST") {
        return new Response(
          JSON.stringify({
            summary: {
              status: "SUCCESS",
              fetchedQuotesCount: 42,
              failedQuotesCount: 0,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.startsWith("/api/admin/data-health")) {
        return new Response(JSON.stringify(mockDataHealth), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.startsWith("/api/admin/instruments") && method === "GET") {
        return new Response(JSON.stringify({ items: mockInstruments }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.startsWith("/api/admin/users") && method === "GET") {
        return new Response(JSON.stringify({ items: mockUsers }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.startsWith(`/api/admin/users/${INVESTOR_ID}`) && method === "PATCH") {
        return new Response(
          JSON.stringify({
            item: { ...mockUsers[1], status: "SUSPENDED" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.startsWith("/api/admin/invites") && method === "GET") {
        return new Response(JSON.stringify({ items: mockInvites }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url === "/api/admin/invites" && method === "POST") {
        return new Response(
          JSON.stringify({
            plaintextCode: "INV-9999-BETA-1234",
            invite: mockInvites[0],
          }),
          { status: 201, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.startsWith("/api/admin/invites/inv-1") && method === "DELETE") {
        return new Response(
          JSON.stringify({
            item: { ...mockInvites[0], status: "REVOKED" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.startsWith("/api/admin/audit-logs")) {
        return new Response(JSON.stringify(mockAuditLogs), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ detail: "Not found" }), {
        status: 404,
      });
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("renders Privacy-by-Design Boundary Banner and Data Health metrics", async () => {
    render(<AdminConsoleClient currentAdminId={ADMIN_ID} />);

    expect(
      screen.getByText(/Privacy-by-Design Boundary Active/i)
    ).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText("42")).toBeInTheDocument();
    });
    expect(screen.getByText(/Active Distinct Tickers/i)).toBeInTheDocument();
    expect(screen.getByText(/1 fetch failure/i)).toBeInTheDocument();
  });

  it("navigates across Global Dictionary, Users & Invites, and Immutable Audit Log tabs", async () => {
    const user = userEvent.setup();
    render(<AdminConsoleClient currentAdminId={ADMIN_ID} />);

    await waitFor(() => {
      expect(screen.getByText("42")).toBeInTheDocument();
    });

    // Global Dictionary tab
    await user.click(screen.getByRole("tab", { name: /Global Dictionary/i }));
    await waitFor(() => {
      expect(screen.getByText("VWCE.DE")).toBeInTheDocument();
    });

    // Users & Invites tab
    await user.click(screen.getByRole("tab", { name: /Users & Invites/i }));
    await waitFor(() => {
      expect(screen.getByText("investor@example.com")).toBeInTheDocument();
    });
    expect(screen.getByText("Current Admin")).toBeInTheDocument();

    // Suspend investor
    await user.click(screen.getByRole("button", { name: /^Suspend$/i }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        `/api/admin/users/${INVESTOR_ID}`,
        expect.objectContaining({ method: "PATCH" })
      );
    });

    // Revoke invite
    await user.click(screen.getByRole("button", { name: /^Revoke$/i }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/admin/invites/inv-1",
        expect.objectContaining({ method: "DELETE" })
      );
    });

    // Immutable Audit Log tab
    await user.click(screen.getByRole("tab", { name: /Immutable Audit Log/i }));
    await waitFor(() => {
      expect(screen.getByText("INVITE_CREATED")).toBeInTheDocument();
    });
  });

  it("generates an invite code via modal and displays the one-time plaintext code", async () => {
    const user = userEvent.setup();
    render(<AdminConsoleClient currentAdminId={ADMIN_ID} />);

    await waitFor(() => {
      expect(screen.getByText("42")).toBeInTheDocument();
    });

    await user.click(
      screen.getByRole("button", { name: /\+ Generate Invite Code/i })
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: /Issue & Log Audit Entry/i })
    );

    await waitFor(() => {
      expect(
        screen.getByDisplayValue("INV-9999-BETA-1234")
      ).toBeInTheDocument();
    });
  });

  it("displays an accessible alert banner when API fetch fails", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: "403 Forbidden" }), {
        status: 403,
        headers: { "Content-Type": "application/problem+json" },
      })
    );

    render(<AdminConsoleClient currentAdminId={ADMIN_ID} />);

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("403 Forbidden");
    });
  });
});
