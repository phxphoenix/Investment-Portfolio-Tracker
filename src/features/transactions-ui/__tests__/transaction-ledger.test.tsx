import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PrivacyModeProvider } from "@/components/shell/PrivacyModeContext";
import type {
  AccountDto,
  TransactionDto,
} from "@/features/ledger/contracts";
import { TransactionLedgerView } from "@/features/transactions-ui/components/TransactionLedgerView";
import type { InstrumentOption } from "@/features/transactions-ui/types";

const ACCOUNTS: AccountDto[] = [
  {
    id: "11111111-1111-4111-8111-111111111111",
    name: "XTB",
    brokerType: "XTB",
    currency: "PLN",
    transactionCount: 3,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
  {
    id: "22222222-2222-4222-8222-222222222222",
    name: "mBank",
    brokerType: "MBANK",
    currency: "PLN",
    transactionCount: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
];

const INSTRUMENTS: InstrumentOption[] = [
  {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    ticker: "MSFT",
    isin: "US5949181045",
    mic: "XNAS",
    name: "Microsoft Corp",
    currency: "USD",
  },
  {
    id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    ticker: "CDR.WA",
    isin: "PLOPTTC00011",
    mic: "XWAR",
    name: "CD Projekt SA",
    currency: "PLN",
  },
];

const SAMPLE_TRANSACTIONS: TransactionDto[] = [
  {
    id: "tx-1",
    accountId: ACCOUNTS[0]!.id,
    accountName: "XTB",
    accountBrokerType: "XTB",
    instrumentId: INSTRUMENTS[0]!.id,
    instrumentTicker: "MSFT",
    instrumentIsin: "US5949181045",
    instrumentMic: "XNAS",
    instrumentName: "Microsoft Corp",
    type: "BUY",
    executedAt: "2026-12-09T14:22:00.000Z",
    quantity: "0.87654322",
    unitPrice: "120.00",
    currency: "USD",
    fxRateToBase: "4.2000",
    fee: "0.00",
    splitRatio: null,
    importHash: null,
    notes: "Fractional lot",
    totalNative: "105.19",
    totalBase: "441.78",
    createdAt: "2026-12-09T14:22:00.000Z",
    updatedAt: "2026-12-09T14:22:00.000Z",
  },
  {
    id: "tx-2",
    accountId: ACCOUNTS[0]!.id,
    accountName: "XTB",
    accountBrokerType: "XTB",
    instrumentId: INSTRUMENTS[0]!.id,
    instrumentTicker: "MSFT",
    instrumentIsin: "US5949181045",
    instrumentMic: "XNAS",
    instrumentName: "Microsoft Corp",
    type: "SPLIT",
    executedAt: "2026-11-28T16:00:00.000Z",
    quantity: "0",
    unitPrice: "0",
    currency: "USD",
    fxRateToBase: "1.0000",
    fee: "0",
    splitRatio: "4",
    importHash: null,
    notes: null,
    totalNative: "0.00",
    totalBase: "0.00",
    createdAt: "2026-11-28T16:00:00.000Z",
    updatedAt: "2026-11-28T16:00:00.000Z",
  },
  {
    id: "tx-3",
    accountId: ACCOUNTS[0]!.id,
    accountName: "XTB",
    accountBrokerType: "XTB",
    instrumentId: INSTRUMENTS[0]!.id,
    instrumentTicker: "MSFT",
    instrumentIsin: "US5949181045",
    instrumentMic: "XNAS",
    instrumentName: "Microsoft Corp",
    type: "DIVIDEND",
    executedAt: "2026-11-15T08:00:00.000Z",
    quantity: "0",
    unitPrice: "22.40",
    currency: "USD",
    fxRateToBase: "4.1200",
    fee: "0.00",
    splitRatio: null,
    importHash: null,
    notes: null,
    totalNative: "22.40",
    totalBase: "92.29",
    createdAt: "2026-11-15T08:00:00.000Z",
    updatedAt: "2026-11-15T08:00:00.000Z",
  },
];

function renderWithProviders(
  ui: React.ReactElement,
  options?: { initialPrivacyMode?: boolean }
) {
  return render(
    <PrivacyModeProvider
      initialPrivacyMode={options?.initialPrivacyMode ?? false}
      syncToServer={false}
    >
      {ui}
    </PrivacyModeProvider>
  );
}

describe("TransactionLedgerView (S6)", () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("renders populated ledger rows and masks monetary amounts in Privacy Mode while keeping quantities and ratios visible", () => {
    renderWithProviders(
      <TransactionLedgerView
        initialTransactions={SAMPLE_TRANSACTIONS}
        initialNextCursor={null}
        initialHasMore={false}
        accounts={ACCOUNTS}
        instruments={INSTRUMENTS}
      />,
      { initialPrivacyMode: true }
    );

    // Quantities, split ratio, FX rates, and tickers remain legible
    expect(screen.getByText("0.87654322")).toBeInTheDocument();
    expect(screen.getByText("4 : 1")).toBeInTheDocument();
    expect(screen.getByText("4.2000")).toBeInTheDocument();
    expect(screen.getByText("Cost unchanged")).toBeInTheDocument();

    // Monetary amounts are masked in DOM text nodes
    expect(screen.queryByText(/441\.78/)).not.toBeInTheDocument();
    expect(screen.queryByText(/120\.00 USD/)).not.toBeInTheDocument();
    expect(screen.queryByText(/\+92\.29 PLN/)).not.toBeInTheDocument();

    const maskedNodes = screen.getAllByTestId("monetary-masked");
    expect(maskedNodes.length).toBeGreaterThanOrEqual(4);
    expect(
      maskedNodes.some((node) => node.textContent?.includes("+*** PLN"))
    ).toBe(true);
  });

  it("opens the drawer, auto-prefills historical NBP FX rate for USD BUY, and submits POST /api/transactions", async () => {
    const user = userEvent.setup();

    const createdTx: TransactionDto = {
      ...SAMPLE_TRANSACTIONS[0]!,
      id: "tx-created",
      quantity: "1.50000000",
      unitPrice: "100.00",
      fxRateToBase: "4.0512",
      totalNative: "150.00",
      totalBase: "607.68",
    };

    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.startsWith("/api/fx?")) {
        return new Response(
          JSON.stringify({
            baseCurrency: "USD",
            quoteCurrency: "PLN",
            rate: "4.0512",
            rateDate: "2026-12-08",
            requestedDate: "2026-12-09",
            source: "NBP",
            asOf: "2026-12-08T12:00:00.000Z",
            isFallbackDate: true,
            isStale: false,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url === "/api/transactions" && init?.method === "POST") {
        return new Response(JSON.stringify({ ok: true, data: createdTx }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.startsWith("/api/transactions?")) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              items: [createdTx, ...SAMPLE_TRANSACTIONS],
              nextCursor: null,
              hasMore: false,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("Not Found", { status: 404 });
    });

    renderWithProviders(
      <TransactionLedgerView
        initialTransactions={SAMPLE_TRANSACTIONS}
        initialNextCursor={null}
        initialHasMore={false}
        accounts={ACCOUNTS}
        instruments={INSTRUMENTS}
      />
    );

    await user.click(
      screen.getByRole("button", { name: /\+ Record Transaction/i })
    );

    const dialog = screen.getByRole("dialog", { name: /Record Transaction/i });
    expect(dialog).toBeInTheDocument();

    // Auto-prefill from /api/fx for default USD instrument (MSFT)
    await waitFor(() => {
      expect(
        within(dialog).getByLabelText(/FX Rate → PLN/i)
      ).toHaveValue("4.0512");
    });
    expect(
      within(dialog).getByText(/NBP rate from 2026-12-08/i)
    ).toBeInTheDocument();

    await user.type(
      within(dialog).getByLabelText(/Quantity/i),
      "1.50000000"
    );
    await user.type(
      within(dialog).getByLabelText(/Unit Price/i),
      "100.00"
    );

    await user.click(
      within(dialog).getByRole("button", { name: /Save to Ledger/i })
    );

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    const postCall = fetchMock.mock.calls.find(
      ([u, init]) => String(u) === "/api/transactions" && init?.method === "POST"
    );
    expect(postCall).toBeDefined();
    const sentBody = JSON.parse(String(postCall?.[1]?.body)) as Record<
      string,
      unknown
    >;
    expect(sentBody.type).toBe("BUY");
    expect(sentBody.quantity).toBe("1.50000000");
    expect(sentBody.unitPrice).toBe("100.00");
    expect(sentBody.fxRateToBase).toBe("4.0512");
  });

  it("switches to SPLIT ratio mode and submits canonical splitRatio payload", async () => {
    const user = userEvent.setup();

    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.startsWith("/api/fx?")) {
        return new Response(
          JSON.stringify({
            baseCurrency: "USD",
            quoteCurrency: "PLN",
            rate: "4.0000",
            rateDate: "2026-12-09",
            requestedDate: "2026-12-09",
            source: "NBP",
            asOf: "2026-12-09T12:00:00.000Z",
            isFallbackDate: false,
            isStale: false,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url === "/api/transactions" && init?.method === "POST") {
        return new Response(
          JSON.stringify({ ok: true, data: SAMPLE_TRANSACTIONS[1] }),
          { status: 201, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          data: { items: SAMPLE_TRANSACTIONS, nextCursor: null, hasMore: false },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    renderWithProviders(
      <TransactionLedgerView
        initialTransactions={SAMPLE_TRANSACTIONS}
        initialNextCursor={null}
        initialHasMore={false}
        accounts={ACCOUNTS}
        instruments={INSTRUMENTS}
      />
    );

    await user.click(
      screen.getByRole("button", { name: /\+ Record Transaction/i })
    );
    const dialog = screen.getByRole("dialog", { name: /Record Transaction/i });

    await user.selectOptions(within(dialog).getByLabelText(/^Type$/i), "SPLIT");

    expect(
      within(dialog).getByLabelText(/Split Ratio/i)
    ).toBeInTheDocument();
    expect(within(dialog).queryByLabelText(/Quantity/i)).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText(/FX Rate/i)).not.toBeInTheDocument();

    await user.type(within(dialog).getByLabelText(/Split Ratio/i), "4");
    await user.click(
      within(dialog).getByRole("button", { name: /Save to Ledger/i })
    );

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    const postCall = fetchMock.mock.calls.find(
      ([u, init]) => String(u) === "/api/transactions" && init?.method === "POST"
    );
    const sentBody = JSON.parse(String(postCall?.[1]?.body)) as Record<
      string,
      unknown
    >;
    expect(sentBody.type).toBe("SPLIT");
    expect(sentBody.splitRatio).toBe("4");
    expect(sentBody.quantity).toBe("0");
    expect(sentBody.unitPrice).toBe("0");
    expect(sentBody.fxRateToBase).toBe("1");
  });

  it("surfaces RFC 9457 422 OVERSELL_VIOLATION inline with role=alert inside the drawer", async () => {
    const user = userEvent.setup();

    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.startsWith("/api/fx?")) {
        return new Response(
          JSON.stringify({
            baseCurrency: "USD",
            quoteCurrency: "PLN",
            rate: "4.1000",
            rateDate: "2026-12-09",
            requestedDate: "2026-12-09",
            source: "NBP",
            asOf: "2026-12-09T12:00:00.000Z",
            isFallbackDate: false,
            isStale: false,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url === "/api/transactions" && init?.method === "POST") {
        return new Response(
          JSON.stringify({
            type: "https://api.portfolio.local/problems/oversell-violation",
            title: "Oversell Violation",
            status: 422,
            code: "OVERSELL_VIOLATION",
            detail:
              "Attempted SELL of 4.0000 shares exceeds available open quantity (3.0000).",
            traceId: "trace-422",
          }),
          {
            status: 422,
            headers: { "Content-Type": "application/problem+json" },
          }
        );
      }
      return new Response("Not Found", { status: 404 });
    });

    renderWithProviders(
      <TransactionLedgerView
        initialTransactions={SAMPLE_TRANSACTIONS}
        initialNextCursor={null}
        initialHasMore={false}
        accounts={ACCOUNTS}
        instruments={INSTRUMENTS}
      />
    );

    await user.click(
      screen.getByRole("button", { name: /\+ Record Transaction/i })
    );
    const dialog = screen.getByRole("dialog", { name: /Record Transaction/i });

    await waitFor(() => {
      expect(within(dialog).getByLabelText(/FX Rate → PLN/i)).toHaveValue(
        "4.1000"
      );
    });

    await user.selectOptions(within(dialog).getByLabelText(/^Type$/i), "SELL");
    await user.type(within(dialog).getByLabelText(/Quantity/i), "4");
    await user.type(within(dialog).getByLabelText(/Unit Price/i), "150");
    await user.click(
      within(dialog).getByRole("button", { name: /Save to Ledger/i })
    );

    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent("422");
    expect(alert).toHaveTextContent("OVERSELL_VIOLATION");
    expect(alert).toHaveTextContent(
      /Attempted SELL of 4\.0000 shares exceeds available open quantity/i
    );
    // Drawer stays open so user can fix quantity
    expect(dialog).toBeInTheDocument();
  });

  it("supports deleting a transaction via confirmation modal and cursor pagination via Load more", async () => {
    const user = userEvent.setup();

    const page2Tx: TransactionDto = {
      ...SAMPLE_TRANSACTIONS[0]!,
      id: "tx-page-2",
      instrumentTicker: "CDR.WA",
      instrumentMic: "XWAR",
      accountName: "mBank",
      quantity: "2.00000000",
    };

    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/api/transactions/tx-1" && init?.method === "DELETE") {
        return new Response(
          JSON.stringify({ ok: true, data: { id: "tx-1", deleted: true } }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("cursor=cursor-1")) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: { items: [page2Tx], nextCursor: null, hasMore: false },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            items: SAMPLE_TRANSACTIONS.slice(1),
            nextCursor: null,
            hasMore: false,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    renderWithProviders(
      <TransactionLedgerView
        initialTransactions={SAMPLE_TRANSACTIONS}
        initialNextCursor="cursor-1"
        initialHasMore={true}
        accounts={ACCOUNTS}
        instruments={INSTRUMENTS}
      />
    );

    // Cursor pagination "Load more"
    await user.click(screen.getByRole("button", { name: /Load more/i }));
    await waitFor(() => {
      expect(screen.getByText(/CDR\.WA · XWAR/i)).toBeInTheDocument();
    });

    // Delete modal confirmation
    const deleteBtns = screen.getAllByRole("button", { name: /^Delete /i });
    await user.click(deleteBtns[0]!);

    const modal = screen.getByRole("dialog", { name: /Delete Transaction/i });
    await user.click(
      within(modal).getByRole("button", { name: /Confirm Delete/i })
    );

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(
      fetchMock.mock.calls.some(
        ([u, init]) =>
          String(u) === "/api/transactions/tx-1" && init?.method === "DELETE"
      )
    ).toBe(true);
  });

  it("renders empty state and error state with accessible retry and primary CTA", () => {
    const { rerender } = renderWithProviders(
      <TransactionLedgerView
        initialTransactions={[]}
        initialNextCursor={null}
        initialHasMore={false}
        accounts={ACCOUNTS}
        instruments={INSTRUMENTS}
      />
    );

    expect(
      screen.getByText(/No Transactions Recorded Yet/i)
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /\+ Record First Transaction/i })
    ).toBeInTheDocument();

    rerender(
      <PrivacyModeProvider initialPrivacyMode={false} syncToServer={false}>
        <TransactionLedgerView
          initialTransactions={[]}
          initialNextCursor={null}
          initialHasMore={false}
          accounts={ACCOUNTS}
          instruments={INSTRUMENTS}
          initialError="Database connection timed out."
        />
      </PrivacyModeProvider>
    );

    // Re-mount cleanly to test initialError state
    cleanup();
    renderWithProviders(
      <TransactionLedgerView
        initialTransactions={[]}
        initialNextCursor={null}
        initialHasMore={false}
        accounts={ACCOUNTS}
        instruments={INSTRUMENTS}
        initialError="Database connection timed out."
      />
    );

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(/Database connection timed out/i);
    expect(screen.getByRole("button", { name: /Retry/i })).toBeInTheDocument();
  });

  it("syncs selected instrumentId and currency when filtering instruments by search query", async () => {
    const user = userEvent.setup();
    const captured: { body: Record<string, unknown> | null } = { body: null };
    const makeJson = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), {
        status,
        headers: { "Content-Type": "application/json" },
      });

    fetchMock.mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === "/api/transactions" && init?.method === "POST") {
          captured.body = JSON.parse(String(init.body ?? "{}")) as Record<
            string,
            unknown
          >;
          return makeJson(
            {
              data: {
                ...SAMPLE_TRANSACTIONS[0],
                id: "tx-cdr-1",
                instrumentId: INSTRUMENTS[1]!.id,
                instrumentTicker: "CDR.WA",
                instrumentMic: "XWAR",
                instrumentName: "CD Projekt SA",
                currency: "PLN",
                fxRateToBase: "1.0000",
              },
            },
            201
          );
        }
        if (url.startsWith("/api/transactions")) {
          return makeJson({
            data: {
              items: SAMPLE_TRANSACTIONS,
              nextCursor: null,
              hasMore: false,
            },
          });
        }
        return makeJson({
          rate: "4.0500",
          rateDate: "2026-12-09",
          requestedDate: "2026-12-09",
          isFallbackDate: false,
        });
      }
    );

    renderWithProviders(
      <TransactionLedgerView
        initialTransactions={SAMPLE_TRANSACTIONS}
        initialNextCursor={null}
        initialHasMore={false}
        accounts={ACCOUNTS}
        instruments={INSTRUMENTS}
      />
    );

    await user.click(
      screen.getByRole("button", { name: /\+ Record Transaction/i })
    );
    const dialog = screen.getByRole("dialog");

    // Default instrument is index 0 (MSFT / USD). Filter down to CDR without touching <select>.
    const searchInput = within(dialog).getByLabelText(/Filter Instruments/i);
    await user.type(searchInput, "CDR");

    const instrumentSelect = within(dialog).getByLabelText(
      /Instrument \(Ticker \/ ISIN\)/i
    ) as HTMLSelectElement;
    expect(instrumentSelect.value).toBe(INSTRUMENTS[1]!.id);

    const currencySelect = within(dialog).getByLabelText(
      /^Currency$/i
    ) as HTMLSelectElement;
    expect(currencySelect.value).toBe("PLN");

    await user.clear(within(dialog).getByLabelText(/Quantity/i));
    await user.type(within(dialog).getByLabelText(/Quantity/i), "145");
    await user.clear(within(dialog).getByLabelText(/Unit Price/i));
    await user.type(within(dialog).getByLabelText(/Unit Price/i), "123");

    await user.click(
      within(dialog).getByRole("button", { name: /Save to Ledger/i })
    );

    await waitFor(() => {
      expect(captured.body).not.toBeNull();
    });

    expect(captured.body?.instrumentId).toBe(INSTRUMENTS[1]!.id);
    expect(captured.body?.currency).toBe("PLN");
    expect(captured.body?.fxRateToBase).toBe("1.0000");
  });
});
