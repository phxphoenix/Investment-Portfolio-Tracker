import { describe, expect, it } from "vitest";
import { toDecimal } from "@/features/ledger/server/decimal-math";
import {
  computeHoldingsSummary,
  type HoldingsComputationInput,
} from "@/features/ledger/server/holdings-service";

const ACC_XTB = "11111111-1111-4111-8111-111111111111";
const ACC_IKE = "22222222-2222-4222-8222-222222222222";
const INSTR_VWCE = "33333333-3333-4333-8333-333333333333";
const INSTR_BTC = "44444444-4444-4444-8444-444444444444";
const INSTR_CDR = "55555555-5555-4555-8555-555555555555";
const TAG_RETIRE = "66666666-6666-4666-8666-666666666666";

const NOW = new Date("2026-12-11T12:00:00Z");

function baseInput(): HoldingsComputationInput {
  return {
    baseCurrency: "PLN",
    now: NOW,
    accounts: [
      { id: ACC_XTB, name: "XTB", brokerType: "XTB", currency: "PLN" },
      { id: ACC_IKE, name: "IKE", brokerType: "IKE", currency: "PLN" },
    ],
    instruments: [
      {
        id: INSTR_VWCE,
        ticker: "VWCE.DE",
        isin: "IE00BK5BQT80",
        mic: "XETR",
        name: "Vanguard FTSE All-World",
        assetClass: "ETF",
        listingCountry: "DE",
        exposureRegion: "Global",
        currency: "EUR",
      },
      {
        id: INSTR_BTC,
        ticker: "BTC-USD",
        isin: null,
        mic: "CRYPTO",
        name: "Bitcoin",
        assetClass: "CRYPTO",
        listingCountry: "GLOBAL",
        exposureRegion: "Global",
        currency: "USD",
      },
      {
        id: INSTR_CDR,
        ticker: "CDR.WA",
        isin: "PLOPTTC00011",
        mic: "XWAR",
        name: "CD PROJEKT",
        assetClass: "STOCK",
        listingCountry: "PL",
        exposureRegion: "Poland",
        currency: "PLN",
      },
    ],
    transactions: [
      // XTB holds 2 VWCE bought @ 100 EUR, FX 4.00
      {
        id: "tx-1",
        accountId: ACC_XTB,
        instrumentId: INSTR_VWCE,
        type: "BUY",
        executedAt: "2026-11-01T10:00:00Z",
        quantity: "2",
        unitPrice: "100",
        currency: "EUR",
        fxRateToBase: "4.00",
        fee: "0",
        splitRatio: null,
      },
      // IKE holds 3 VWCE bought @ 110 EUR, FX 4.20
      {
        id: "tx-2",
        accountId: ACC_IKE,
        instrumentId: INSTR_VWCE,
        type: "BUY",
        executedAt: "2026-11-05T10:00:00Z",
        quantity: "3",
        unitPrice: "110",
        currency: "EUR",
        fxRateToBase: "4.20",
        fee: "0",
        splitRatio: null,
      },
      // XTB holds 0.5 BTC bought @ 60000 USD, FX 4.00
      {
        id: "tx-3",
        accountId: ACC_XTB,
        instrumentId: INSTR_BTC,
        type: "BUY",
        executedAt: "2026-11-10T10:00:00Z",
        quantity: "0.5",
        unitPrice: "60000",
        currency: "USD",
        fxRateToBase: "4.00",
        fee: "0",
        splitRatio: null,
      },
      // IKE bought & fully closed CDR.WA for realized profit
      {
        id: "tx-4",
        accountId: ACC_IKE,
        instrumentId: INSTR_CDR,
        type: "BUY",
        executedAt: "2026-11-01T10:00:00Z",
        quantity: "10",
        unitPrice: "150",
        currency: "PLN",
        fxRateToBase: "1.00",
        fee: "0",
        splitRatio: null,
      },
      {
        id: "tx-5",
        accountId: ACC_IKE,
        instrumentId: INSTR_CDR,
        type: "SELL",
        executedAt: "2026-11-20T10:00:00Z",
        quantity: "10",
        unitPrice: "175",
        currency: "PLN",
        fxRateToBase: "1.00",
        fee: "0",
        splitRatio: null,
      },
    ],
    quotes: [
      {
        instrumentId: INSTR_VWCE,
        price: "120.00",
        currency: "EUR",
        previousClose: "118.00",
        changePct: "1.6949",
        asOf: new Date("2026-12-11T11:50:00Z"), // 10m old -> fresh
        source: "yahoo",
      },
      {
        instrumentId: INSTR_BTC,
        price: "65000.00",
        currency: "USD",
        previousClose: "64000.00",
        changePct: "1.5625",
        asOf: new Date("2026-12-11T11:18:00Z"), // 42m old -> stale crypto (>30m)
        source: "coingecko",
      },
    ],
    fxRates: [
      {
        baseCurrency: "EUR",
        quoteCurrency: "PLN",
        rate: "4.30",
        rateDate: "2026-12-11",
        asOf: new Date("2026-12-11T11:00:00Z"),
        source: "nbp",
      },
      {
        baseCurrency: "USD",
        quoteCurrency: "PLN",
        rate: "4.10",
        rateDate: "2026-12-11",
        asOf: new Date("2026-12-11T11:00:00Z"),
        source: "nbp",
      },
    ],
    overrides: [
      {
        instrumentId: INSTR_VWCE,
        aliasName: "All-World Core ETF",
        overrideAssetClass: null,
        overrideExposureRegion: "Developed & EM",
      },
    ],
    tagsByInstrument: {
      [INSTR_VWCE]: [
        { id: TAG_RETIRE, name: "retirement", colorToken: "viz-1" },
      ],
    },
  };
}

describe("Holdings valuation & multi-account aggregation (AC-04..08, AC-13)", () => {
  it("aggregates multi-account open holdings accurately and flags stale crypto quote (AC-04, AC-13)", () => {
    const summary = computeHoldingsSummary(baseInput(), {
      accountId: "all",
      effectiveStatus: "open",
    });

    // Only VWCE (open in XTB+IKE) and BTC (open in XTB) should appear; CDR is closed
    expect(summary.items).toHaveLength(2);
    expect(summary.hasStaleData).toBe(true);
    expect(summary.staleCount).toBe(1);

    const vwce = summary.items.find((i) => i.instrumentId === INSTR_VWCE)!;
    expect(vwce.displayName).toBe("All-World Core ETF");
    expect(vwce.effectiveExposureRegion).toBe("Developed & EM");
    expect(vwce.quantity).toBe("5.00000000");
    expect(vwce.costBasisNative).toBe("530.0000");
    expect(vwce.costBasisBase).toBe("2186.0000");
    expect(vwce.marketValueNative).toBe("600.0000");
    expect(vwce.marketValueBase).toBe("2580.0000");
    expect(vwce.accounts).toHaveLength(2);
    expect(vwce.isStale).toBe(false);

    // Price + FX identity holds
    const pricePlusFx = toDecimal(vwce.unrealizedPriceReturnBase).plus(
      toDecimal(vwce.unrealizedFxImpactBase)
    );
    expect(pricePlusFx.toFixed(4)).toBe(vwce.unrealizedTotalPnlBase);

    const btc = summary.items.find((i) => i.instrumentId === INSTR_BTC)!;
    expect(btc.isStale).toBe(true);
    expect(btc.quoteStatus).toBe("stale");

    // Weights sum to 100.00%
    const totalWeight = summary.items.reduce(
      (acc, item) => acc.plus(toDecimal(item.weightPct)),
      toDecimal(0)
    );
    expect(totalWeight.toFixed(2)).toBe("100.00");
  });

  it("filters cleanly by single logical account and closed status (AC-04, AC-06)", () => {
    const ikeOpen = computeHoldingsSummary(baseInput(), {
      accountId: ACC_IKE,
      effectiveStatus: "open",
    });
    expect(ikeOpen.items).toHaveLength(1);
    expect(ikeOpen.items[0]!.ticker).toBe("VWCE.DE");
    expect(ikeOpen.items[0]!.quantity).toBe("3.00000000");
    expect(ikeOpen.items[0]!.weightPct).toBe("100.00");
    expect(ikeOpen.hasStaleData).toBe(false);

    const ikeClosed = computeHoldingsSummary(baseInput(), {
      accountId: ACC_IKE,
      effectiveStatus: "closed",
    });
    expect(ikeClosed.items).toHaveLength(1);
    expect(ikeClosed.items[0]!.ticker).toBe("CDR.WA");
    expect(ikeClosed.items[0]!.status).toBe("CLOSED");
    expect(ikeClosed.items[0]!.realizedPnlBase).toBe("250.0000");
    expect(ikeClosed.items[0]!.isStale).toBe(false);
  });

  it("filters by custom tag and overridden exposureRegion while re-normalizing weights to 100% (AC-07, AC-08)", () => {
    const filtered = computeHoldingsSummary(baseInput(), {
      accountId: "all",
      effectiveStatus: "open",
      tagId: TAG_RETIRE,
      exposureRegion: "developed & em",
    });
    expect(filtered.items).toHaveLength(1);
    expect(filtered.items[0]!.ticker).toBe("VWCE.DE");
    expect(filtered.items[0]!.weightPct).toBe("100.00");
  });

  it("falls back gracefully to cost basis without crashing when quotes and FX rates are missing (AC-13)", () => {
    const input = baseInput();
    input.quotes = [];
    input.fxRates = [];

    const summary = computeHoldingsSummary(input, {
      accountId: ACC_XTB,
      effectiveStatus: "open",
    });

    expect(summary.items).toHaveLength(2);
    expect(summary.hasStaleData).toBe(true);
    for (const item of summary.items) {
      expect(item.currentPriceNative).toBeNull();
      expect(item.valuationSource).toBe("COST_FALLBACK");
      expect(item.quoteStatus).toBe("missing");
      expect(item.fxStatus).toBe("missing");
      expect(item.marketValueBase).toBe(item.costBasisBase);
      expect(item.unrealizedTotalPnlBase).toBe("0.0000");
    }
  });
});
