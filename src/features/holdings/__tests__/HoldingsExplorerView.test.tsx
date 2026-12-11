// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PrivacyModeProvider } from "@/components/shell/PrivacyModeContext";
import { HoldingsExplorerView } from "@/features/holdings/components/HoldingsExplorerView";
import type {
  AccountDto,
  HoldingDto,
  HoldingsSummaryResponseDto,
} from "@/features/ledger/contracts";
import type { TagDto } from "@/features/taxonomy/contracts";

const SAMPLE_ACCOUNTS: AccountDto[] = [
  {
    id: "11111111-1111-4111-8111-111111111111",
    name: "IKE",
    brokerType: "IKE",
    currency: "PLN",
    transactionCount: 4,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
  {
    id: "22222222-2222-4222-8222-222222222222",
    name: "Crypto",
    brokerType: "CRYPTO",
    currency: "USD",
    transactionCount: 2,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
];

const SAMPLE_TAGS: TagDto[] = [
  {
    id: "99999999-9999-4999-8999-999999999999",
    name: "retirement",
    colorToken: "viz-1",
    instrumentCount: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
  },
];

const OPEN_VWCE: HoldingDto = {
  instrumentId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  ticker: "VWCE.DE",
  isin: "IE00BK5BQT80",
  mic: "XETR",
  name: "Vanguard FTSE All-World",
  displayName: "Vanguard FTSE All-World",
  assetClass: "ETF",
  effectiveAssetClass: "ETF",
  listingCountry: "DE",
  exposureRegion: "Global",
  effectiveExposureRegion: "Global",
  currency: "EUR",
  status: "OPEN",
  quantity: "220.50000000",
  avgCostNative: "109.4000",
  avgCostBase: "470.4200",
  avgFxRate: "4.30000000",
  costBasisNative: "24122.7000",
  costBasisBase: "103727.6100",
  currentPriceNative: "126.6800",
  valuationPriceNative: "126.6800",
  currentFxRate: "4.29000000",
  marketValueNative: "27932.9400",
  marketValueBase: "119845.0000",
  unrealizedPriceReturnBase: "16384.0300",
  unrealizedFxImpactBase: "-266.6400",
  unrealizedTotalPnlBase: "16117.3900",
  unrealizedPriceReturnPct: "15.80",
  unrealizedFxImpactPct: "-1.40",
  unrealizedTotalPnlPct: "14.40",
  realizedPnlBase: "0.0000",
  capitalRealizedPnlBase: "0.0000",
  dividendsGrossBase: "0.0000",
  whtBase: "0.0000",
  netDividendsBase: "0.0000",
  feesBase: "0.0000",
  tradingFeesBase: "0.0000",
  weightPct: "80.34",
  valuationSource: "MARKET_QUOTE",
  quoteStatus: "fresh",
  quoteAsOf: "2026-12-11T16:45:00.000Z",
  quoteSource: "yahoo",
  previousCloseNative: "125.0000",
  dailyChangePct: "1.34",
  fxStatus: "fresh",
  fxAsOf: "2026-12-11T12:00:00.000Z",
  fxSource: "nbp",
  isStale: false,
  tags: [{ id: SAMPLE_TAGS[0]!.id, name: "retirement", colorToken: "viz-1" }],
  accounts: [
    {
      accountId: SAMPLE_ACCOUNTS[0]!.id,
      accountName: "IKE",
      brokerType: "IKE",
      quantity: "220.50000000",
      avgCostNative: "109.4000",
      avgCostBase: "470.4200",
      costBasisNative: "24122.7000",
      costBasisBase: "103727.6100",
      marketValueNative: "27932.9400",
      marketValueBase: "119845.0000",
      unrealizedPriceReturnBase: "16384.0300",
      unrealizedFxImpactBase: "-266.6400",
      unrealizedTotalPnlBase: "16117.3900",
      realizedPnlBase: "0.0000",
      capitalRealizedPnlBase: "0.0000",
      dividendsGrossBase: "0.0000",
      whtBase: "0.0000",
      netDividendsBase: "0.0000",
      feesBase: "0.0000",
    },
  ],
};

const OPEN_STALE_BTC: HoldingDto = {
  ...OPEN_VWCE,
  instrumentId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  ticker: "BTC-USD",
  isin: null,
  mic: "CRYPTO",
  name: "Bitcoin",
  displayName: "Bitcoin",
  assetClass: "CRYPTO",
  effectiveAssetClass: "CRYPTO",
  currency: "USD",
  quantity: "0.08500000",
  avgCostNative: "64200.0000",
  marketValueBase: "29335.0000",
  weightPct: "19.66",
  unrealizedPriceReturnPct: "34.60",
  unrealizedFxImpactPct: "-1.90",
  quoteStatus: "stale",
  isStale: true,
  tags: [],
  accounts: [
    {
      ...OPEN_VWCE.accounts[0]!,
      accountId: SAMPLE_ACCOUNTS[1]!.id,
      accountName: "Crypto",
      brokerType: "CRYPTO",
    },
  ],
};

const CLOSED_CDR: HoldingDto = {
  ...OPEN_VWCE,
  instrumentId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  ticker: "CDR.WA",
  isin: "PLOPTTC00011",
  mic: "XWAR",
  name: "CD Projekt",
  displayName: "CD Projekt",
  assetClass: "STOCK",
  effectiveAssetClass: "STOCK",
  exposureRegion: "Poland",
  effectiveExposureRegion: "Poland",
  currency: "PLN",
  status: "CLOSED",
  quantity: "0.00000000",
  marketValueBase: "0.0000",
  weightPct: "0.00",
  realizedPnlBase: "1250.0000",
  isStale: false,
  tags: [],
};

const INITIAL_OPEN_SUMMARY: HoldingsSummaryResponseDto = {
  baseCurrency: "PLN",
  accountId: "all",
  status: "open",
  totalMarketValueBase: "149180.0000",
  totalCostBasisBase: "125000.0000",
  totalUnrealizedPnlBase: "24180.0000",
  totalUnrealizedPriceReturnBase: "25000.0000",
  totalUnrealizedFxImpactBase: "-820.0000",
  totalRealizedPnlBase: "0.0000",
  totalNetDividendsBase: "0.0000",
  hasStaleData: true,
  staleCount: 1,
  items: [OPEN_VWCE, OPEN_STALE_BTC],
};

describe("HoldingsExplorerView", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders open holdings with stale badge and switches to Closed Positions (AC-06)", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: true,
        data: {
          ...INITIAL_OPEN_SUMMARY,
          status: "closed",
          hasStaleData: false,
          staleCount: 0,
          items: [CLOSED_CDR],
        },
      }),
    } as Response);

    render(
      <PrivacyModeProvider initialPrivacyMode={false} syncToServer={false}>
        <HoldingsExplorerView
          initialHoldings={INITIAL_OPEN_SUMMARY}
          accounts={SAMPLE_ACCOUNTS}
          tags={SAMPLE_TAGS}
        />
      </PrivacyModeProvider>
    );

    expect(screen.getByText("VWCE.DE")).toBeInTheDocument();
    expect(screen.getByText("BTC-USD")).toBeInTheDocument();
    expect(screen.getByText("Stale")).toBeInTheDocument();
    expect(screen.getByTestId("holdings-stale-banner")).toBeInTheDocument();

    // Toggle to Closed Positions (AC-06)
    const closedBtn = screen.getByRole("button", { name: "Closed Positions" });
    await user.click(closedBtn);

    await waitFor(() => {
      expect(screen.getByText("CDR.WA")).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/api/holdings?status=closed"),
      expect.any(Object)
    );
    expect(screen.getByText("Closed")).toBeInTheDocument();
    expect(screen.getByText("+1 250.00 PLN")).toBeInTheDocument();
  });

  it("masks monetary columns to *** in Privacy Mode while keeping % columns visible (AC-09)", () => {
    const { container } = render(
      <PrivacyModeProvider initialPrivacyMode={true} syncToServer={false}>
        <HoldingsExplorerView
          initialHoldings={INITIAL_OPEN_SUMMARY}
          accounts={SAMPLE_ACCOUNTS}
          tags={SAMPLE_TAGS}
        />
      </PrivacyModeProvider>
    );

    expect(container.textContent).not.toContain("119 845.00");
    expect(container.textContent).not.toContain("109.40");
    expect(container.textContent).not.toContain("29 335.00");

    expect(screen.getAllByTestId("monetary-masked").length).toBeGreaterThan(4);
    expect(screen.getByText("80.34%")).toBeInTheDocument();
    expect(screen.getByText("+15.80%")).toBeInTheDocument();
    expect(screen.getByText("-1.40%")).toBeInTheDocument();
  });

  it("opens InstrumentDrawer when clicking Override on a holding row", async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({ ok: false }),
    } as Response);

    render(
      <PrivacyModeProvider initialPrivacyMode={false} syncToServer={false}>
        <HoldingsExplorerView
          initialHoldings={INITIAL_OPEN_SUMMARY}
          accounts={SAMPLE_ACCOUNTS}
          tags={SAMPLE_TAGS}
        />
      </PrivacyModeProvider>
    );

    const overrideButtons = screen.getAllByRole("button", { name: "Override" });
    await user.click(overrideButtons[0]!);

    expect(
      screen.getByRole("dialog", { name: /Override: VWCE\.DE/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Save Override" })
    ).toBeInTheDocument();
  });
});
