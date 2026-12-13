import { describe, expect, it } from "vitest";
import {
  computeUnrealizedPnlDecomposition,
  formatQuantity,
  formatScale,
  LedgerDecimal,
  toDecimal,
} from "@/features/ledger/server/decimal-math";
import { computeTransactionImportHash } from "@/features/ledger/server/import-hash";

describe("Ledger decimal.js math engine", () => {
  it("configures precision 28 and ROUND_HALF_UP without scientific notation drift", () => {
    expect(LedgerDecimal.precision).toBe(28);
    expect(LedgerDecimal.rounding).toBe(LedgerDecimal.ROUND_HALF_UP);

    // Classic IEEE-754 traps
    const sum = toDecimal("0.1").plus(toDecimal("0.2"));
    expect(sum.toString()).toBe("0.3");

    const satoshi = toDecimal("0.00000001");
    expect(satoshi.toString()).toBe("0.00000001");
    expect(formatQuantity(satoshi)).toBe("0.00000001");

    const tenDp = toDecimal("0.0000000001");
    expect(formatQuantity(tenDp)).toBe("0.0000000001");

    const ac01 = toDecimal("0.12345678").plus(toDecimal("0.87654322"));
    expect(formatQuantity(ac01)).toBe("1.00000000");

    // Half-up rounding check & negative zero normalization
    expect(formatScale("1.005", 2)).toBe("1.01");
    expect(formatScale("-0.000001", 4)).toBe("0.0000");
  });

  it("satisfies exact Price Return + FX Impact === Total Unrealized P&L identity (AC-05)", () => {
    const result = computeUnrealizedPnlDecomposition({
      quantity: toDecimal("1"),
      costBasisNative: toDecimal("100.00"),
      costBasisBase: toDecimal("400.00"),
      currentPriceNative: toDecimal("110.00"),
      currentFxRate: toDecimal("4.50"),
    });

    expect(formatScale(result.marketValueNative, 2)).toBe("110.00");
    expect(formatScale(result.marketValueBase, 2)).toBe("495.00");
    expect(formatScale(result.avgFxRate, 4)).toBe("4.0000");
    expect(formatScale(result.priceReturnBase, 2)).toBe("40.00");
    expect(formatScale(result.fxImpactBase, 2)).toBe("55.00");
    expect(formatScale(result.totalUnrealizedBase, 2)).toBe("95.00");
    expect(
      result.priceReturnBase
        .plus(result.fxImpactBase)
        .eq(result.totalUnrealizedBase)
    ).toBe(true);
    expect(formatScale(result.priceReturnPct!, 2)).toBe("10.00");
    expect(formatScale(result.fxImpactPct!, 2)).toBe("13.75");
    expect(formatScale(result.totalUnrealizedPct!, 2)).toBe("23.75");
  });

  it("preserves exact decomposition identity for arbitrary fractional crypto lots", () => {
    const result = computeUnrealizedPnlDecomposition({
      quantity: toDecimal("0.12345678"),
      costBasisNative: toDecimal("8123.4567"),
      costBasisBase: toDecimal("33123.4567"),
      currentPriceNative: toDecimal("99500.1234"),
      currentFxRate: toDecimal("4.1234"),
    });

    const diff = result.priceReturnBase
      .plus(result.fxImpactBase)
      .minus(result.totalUnrealizedBase)
      .abs();
    expect(diff.lte(toDecimal("0.00000000000000000001"))).toBe(true);
  });

  it("handles zero cost basis open lots cleanly without division by zero", () => {
    const result = computeUnrealizedPnlDecomposition({
      quantity: toDecimal("10"),
      costBasisNative: toDecimal("0"),
      costBasisBase: toDecimal("0"),
      currentPriceNative: toDecimal("25"),
      currentFxRate: toDecimal("4.2"),
    });

    expect(formatScale(result.marketValueBase, 2)).toBe("1050.00");
    expect(formatScale(result.priceReturnBase, 2)).toBe("1050.00");
    expect(formatScale(result.fxImpactBase, 2)).toBe("0.00");
    expect(result.priceReturnPct).toBeNull();
    expect(result.fxImpactPct).toBeNull();
    expect(result.totalUnrealizedPct).toBeNull();
  });

  it("computes deterministic SHA-256 import_hash matching ADR-0003 canonical format", () => {
    const hashA = computeTransactionImportHash({
      accountId: "11111111-1111-4111-8111-111111111111",
      executedAt: new Date("2026-12-01T10:00:00.000Z"),
      instrumentId: "22222222-2222-4222-8222-222222222222",
      type: "BUY",
      quantity: "1.5",
      unitPrice: "100.25",
      currency: "usd",
      fee: "2.5",
      splitRatio: null,
    });
    const hashB = computeTransactionImportHash({
      accountId: "11111111-1111-4111-8111-111111111111",
      executedAt: "2026-12-01T10:00:00Z",
      instrumentId: "22222222-2222-4222-8222-222222222222",
      type: "BUY",
      quantity: "1.5000000000",
      unitPrice: "100.25000000",
      currency: "USD",
      fee: "2.5000",
      splitRatio: null,
    });

    expect(hashA).toMatch(/^[a-f0-9]{64}$/);
    expect(hashA).toBe(hashB);
  });
});
