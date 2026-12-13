// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PrivacyModeProvider } from "@/components/shell/PrivacyModeContext";
import { PortfolioDashboardView } from "@/features/analytics/components/PortfolioDashboardView";
import type { AnalyticsSummaryDto } from "@/features/analytics/contracts";
import type { AccountDto, HoldingDto } from "@/features/ledger/contracts";
import type { TagDto } from "@/features/taxonomy/contracts";

const SAMPLE_ACCOUNTS: AccountDto[] = [
  {
    id: "11111111-1111-4111-8111-111111111111",
    name: "XTB",
    brokerType: "XTB",
    currency: "PLN",
    transactionCount: 12,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
  {
    id: "22222222-2222-4222-8222-222222222222",
    name: "IKE",
    brokerType: "IKE",
    currency: "PLN",
    transactionCount: 8,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
];

const SAMPLE_TAGS: TagDto[] = [
  {
    id: "99999999-9999-4999-8999-999999999999",
    name: "core",
    colorToken: "viz-1",
    instrumentCount: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
  },
];

const SAMPLE_HOLDING: HoldingDto = {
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
  quantity: "100.00000000",
  avgCostNative: "100.0000",
  avgCostBase: "430.0000",
  avgFxRate: "4.30000000",
  costBasisNative: "10000.0000",
  costBasisBase: "220230.3000",
  currentPriceNative: "115.0000",
  valuationPriceNative: "115.0000",
  currentFxRate: "4.25000000",
  marketValueNative: "11500.0000",
  marketValueBase: "248640.5000",
  unrealizedPriceReturnBase: "31095.4000",
  unrealizedFxImpactBase: "-2685.2000",
  unrealizedTotalPnlBase: "28410.2000",
  unrealizedPriceReturnPct: "14.12",
  unrealizedFxImpactPct: "-1.22",
  unrealizedTotalPnlPct: "12.90",
  realizedPnlBase: "4820.0000",
  capitalRealizedPnlBase: "4000.0000",
  dividendsGrossBase: "1000.0000",
  whtBase: "150.0000",
  netDividendsBase: "850.0000",
  feesBase: "30.0000",
  tradingFeesBase: "0.0000",
  weightPct: "62.50",
  valuationSource: "MARKET_QUOTE",
  quoteStatus: "fresh",
  quoteAsOf: "2026-12-11T16:40:00.000Z",
  quoteSource: "yahoo",
  previousCloseNative: "114.0000",
  dailyChangePct: "0.88",
  fxStatus: "fresh",
  fxAsOf: "2026-12-11T12:00:00.000Z",
  fxSource: "nbp",
  isStale: false,
  tags: [{ id: SAMPLE_TAGS[0]!.id, name: "core", colorToken: "viz-1" }],
  accounts: [],
};

function buildPopulatedSummary(
  overrides?: Partial<AnalyticsSummaryDto>
): AnalyticsSummaryDto {
  return {
    baseCurrency: "PLN",
    filters: { accountId: "all" },
    kpis: {
      totalMarketValueBase: "248640.5000",
      totalCostBasisBase: "220230.3000",
      totalUnrealizedPnlBase: "28410.2000",
      totalUnrealizedPnlPct: "12.90",
      totalUnrealizedPriceReturnBase: "31095.4000",
      totalUnrealizedPriceReturnPct: "14.12",
      totalUnrealizedFxImpactBase: "-2685.2000",
      totalUnrealizedFxImpactPct: "-1.22",
      totalRealizedPnlBase: "4820.0000",
      totalRealizedPnlPct: "2.19",
      totalNetDividendsBase: "850.0000",
      openPositionsCount: 2,
      closedPositionsCount: 1,
    },
    allocations: {
      assetClass: [
        {
          key: "ETF",
          label: "ETF",
          valueBase: "155400.3125",
          weightPct: "62.50",
          count: 1,
          colorIndex: 1,
        },
        {
          key: "CRYPTO",
          label: "Crypto",
          valueBase: "93240.1875",
          weightPct: "37.50",
          count: 1,
          colorIndex: 2,
        },
      ],
      mic: [
        {
          key: "XETR",
          label: "XETR (Xetra)",
          valueBase: "248640.5000",
          weightPct: "100.00",
          count: 2,
          colorIndex: 1,
        },
      ],
      exposureRegion: [
        {
          key: "Global",
          label: "Global",
          valueBase: "248640.5000",
          weightPct: "100.00",
          count: 2,
          colorIndex: 1,
        },
      ],
      currency: [
        {
          key: "EUR",
          label: "EUR",
          valueBase: "248640.5000",
          weightPct: "100.00",
          count: 2,
          colorIndex: 1,
        },
      ],
      account: [
        {
          key: SAMPLE_ACCOUNTS[1]!.id,
          label: "IKE",
          valueBase: "200000.0000",
          weightPct: "80.44",
          count: 1,
          colorIndex: 1,
        },
        {
          key: SAMPLE_ACCOUNTS[0]!.id,
          label: "XTB",
          valueBase: "48640.5000",
          weightPct: "19.56",
          count: 1,
          colorIndex: 2,
        },
      ],
    },
    stale: {
      hasStaleData: true,
      staleCount: 1,
      oldestQuoteAt: "2026-12-11T16:08:00.000Z",
      items: [
        {
          instrumentId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
          ticker: "BTC-USD",
          quoteStatus: "stale",
          quoteAsOf: "2026-12-11T16:08:00.000Z",
          fxStatus: "fresh",
          fxAsOf: "2026-12-11T12:00:00.000Z",
        },
      ],
    },
    topHoldings: [SAMPLE_HOLDING],
    availableFilters: {
      exposureRegions: ["Global", "US"],
      currencies: ["EUR", "USD"],
    },
    ...overrides,
  };
}

describe("PortfolioDashboardView", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders KPIs, Price vs FX decomposition, stale banner (AC-13), and switches allocation dimension tabs", async () => {
    const user = userEvent.setup();
    render(
      <PrivacyModeProvider initialPrivacyMode={false} syncToServer={false}>
        <PortfolioDashboardView
          initialSummary={buildPopulatedSummary()}
          accounts={SAMPLE_ACCOUNTS}
          tags={SAMPLE_TAGS}
        />
      </PrivacyModeProvider>
    );

    expect(screen.getByText("Portfolio Overview")).toBeInTheDocument();
    expect(screen.getAllByText("248 640.50 PLN").length).toBeGreaterThan(0);
    expect(screen.getAllByText("+31 095.40 PLN").length).toBeGreaterThan(0);
    expect(screen.getAllByText("-2 685.20 PLN").length).toBeGreaterThan(0);
    expect(screen.getByText("+12.90%")).toBeInTheDocument();

    // Stale banner (AC-13)
    const banner = screen.getByTestId("stale-data-banner");
    expect(banner).toHaveTextContent("BTC-USD");
    expect(banner).toHaveTextContent("2026-12-11 16:08 UTC");

    // Allocation dimension tab switch (Asset Class -> Broker)
    const brokerTab = screen.getByRole("tab", { name: "Broker" });
    await user.click(brokerTab);
    expect(brokerTab).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("80.44%")).toBeInTheDocument();
    expect(screen.getByText("19.56%")).toBeInTheDocument();
  });

  it("masks all monetary figures to *** in DOM under Privacy Mode while keeping % returns and weights visible (AC-09)", () => {
    const { container } = render(
      <PrivacyModeProvider initialPrivacyMode={true} syncToServer={false}>
        <PortfolioDashboardView
          initialSummary={buildPopulatedSummary()}
          accounts={SAMPLE_ACCOUNTS}
          tags={SAMPLE_TAGS}
        />
      </PrivacyModeProvider>
    );

    // Zero raw monetary figures leaked anywhere in DOM text
    expect(container.textContent).not.toContain("248 640.50");
    expect(container.textContent).not.toContain("220 230.30");
    expect(container.textContent).not.toContain("31 095.40");
    expect(container.textContent).not.toContain("2 685.20");
    expect(container.textContent).not.toContain("4 820.00");

    // Masked elements present with accessible label
    const maskedNodes = screen.getAllByTestId("monetary-masked");
    expect(maskedNodes.length).toBeGreaterThan(4);
    expect(maskedNodes[0]).toHaveTextContent("***");

    // Percentage returns and allocation weights remain completely visible
    expect(screen.getByText("+12.90%")).toBeInTheDocument();
    expect(screen.getAllByText("+14.12%").length).toBeGreaterThan(0);
    expect(screen.getAllByText("-1.22%").length).toBeGreaterThan(0);
    expect(screen.getAllByText("62.50%").length).toBeGreaterThan(0);
    expect(screen.getByText("37.50%")).toBeInTheDocument();
  });

  it("renders actionable empty state when portfolio has zero positions", () => {
    const emptySummary = buildPopulatedSummary({
      kpis: {
        totalMarketValueBase: "0.0000",
        totalCostBasisBase: "0.0000",
        totalUnrealizedPnlBase: "0.0000",
        totalUnrealizedPnlPct: null,
        totalUnrealizedPriceReturnBase: "0.0000",
        totalUnrealizedPriceReturnPct: null,
        totalUnrealizedFxImpactBase: "0.0000",
        totalUnrealizedFxImpactPct: null,
        totalRealizedPnlBase: "0.0000",
        totalRealizedPnlPct: null,
        totalNetDividendsBase: "0.0000",
        openPositionsCount: 0,
        closedPositionsCount: 0,
      },
      stale: {
        hasStaleData: false,
        staleCount: 0,
        oldestQuoteAt: null,
        items: [],
      },
      topHoldings: [],
    });

    render(
      <PrivacyModeProvider initialPrivacyMode={false} syncToServer={false}>
        <PortfolioDashboardView
          initialSummary={emptySummary}
          accounts={SAMPLE_ACCOUNTS}
          tags={SAMPLE_TAGS}
        />
      </PrivacyModeProvider>
    );

    expect(
      screen.getByText("Your Portfolio Ledger Is Ready")
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "+ Add First Transaction" })
    ).toHaveAttribute("href", "/ledger");
    expect(
      screen.getByRole("link", { name: "Import Broker CSV / XLSX" })
    ).toHaveAttribute("href", "/import-export");
    expect(screen.queryByTestId("stale-data-banner")).not.toBeInTheDocument();
  });

  it("renders error alert with retry action when initialError is set", () => {
    render(
      <PrivacyModeProvider initialPrivacyMode={false} syncToServer={false}>
        <PortfolioDashboardView
          initialSummary={buildPopulatedSummary()}
          accounts={SAMPLE_ACCOUNTS}
          tags={SAMPLE_TAGS}
          initialError="Database temporarily unreachable."
        />
      </PrivacyModeProvider>
    );

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Database temporarily unreachable.");
    expect(
      screen.getByRole("button", { name: "Retry Valuation" })
    ).toBeInTheDocument();
  });
});
