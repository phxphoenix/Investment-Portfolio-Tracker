import { describe, expect, it } from "vitest";
import { formatQuantity, formatScale } from "@/features/ledger/server/decimal-math";
import {
  type LedgerEventInput,
  replayAccountInstrumentLedger,
} from "@/features/ledger/server/lot-replay";
import { ApiError } from "@/lib/api-error";

const ACC_XTB = "11111111-1111-4111-8111-111111111111";
const INSTR_BTC = "22222222-2222-4222-8222-222222222222";

function makeEvent(
  overrides: Partial<LedgerEventInput> & Pick<LedgerEventInput, "id" | "type" | "executedAt">
): LedgerEventInput {
  return {
    accountId: ACC_XTB,
    instrumentId: INSTR_BTC,
    quantity: "0",
    unitPrice: "0",
    currency: "USD",
    fxRateToBase: "4.00000000",
    fee: "0",
    splitRatio: null,
    ...overrides,
  };
}

describe("Chronological lot replay engine (AC-01, AC-02, AC-03, AC-06)", () => {
  it("computes exact fractional quantities and weighted-average cost with zero float drift (AC-01)", () => {
    const result = replayAccountInstrumentLedger([
      makeEvent({
        id: "tx-2",
        type: "BUY",
        executedAt: "2026-12-02T10:00:00Z",
        quantity: "0.87654322",
        unitPrice: "120.00",
        fxRateToBase: "4.20",
      }),
      makeEvent({
        id: "tx-1",
        type: "BUY",
        executedAt: "2026-12-01T10:00:00Z",
        quantity: "0.12345678",
        unitPrice: "100.00",
        fxRateToBase: "4.00",
      }),
    ]);

    expect(formatQuantity(result.openQty)).toBe("1.00000000");
    expect(result.costBasisNative.toString()).toBe("117.5308644");
    expect(result.avgCostNative.toString()).toBe("117.5308644");
    expect(result.costBasisBase.toString()).toBe("491.16049488");
    expect(result.avgCostBase.toString()).toBe("491.16049488");
  });

  it("handles BUY, partial SELL, DIVIDEND, WHT, and FEE accurately (AC-02, AC-06)", () => {
    const result = replayAccountInstrumentLedger([
      makeEvent({
        id: "tx-1",
        type: "BUY",
        executedAt: "2026-11-01T10:00:00Z",
        quantity: "5",
        unitPrice: "100",
        currency: "PLN",
        fxRateToBase: "1",
        fee: "0",
      }),
      makeEvent({
        id: "tx-2",
        type: "SELL",
        executedAt: "2026-11-10T10:00:00Z",
        quantity: "2",
        unitPrice: "120",
        currency: "PLN",
        fxRateToBase: "1",
        fee: "5",
      }),
      makeEvent({
        id: "tx-3",
        type: "DIVIDEND",
        executedAt: "2026-11-15T10:00:00Z",
        unitPrice: "50",
        currency: "PLN",
        fxRateToBase: "1",
      }),
      makeEvent({
        id: "tx-4",
        type: "WHT",
        executedAt: "2026-11-15T10:00:01Z",
        unitPrice: "9.50",
        currency: "PLN",
        fxRateToBase: "1",
      }),
      makeEvent({
        id: "tx-5",
        type: "FEE",
        executedAt: "2026-11-20T10:00:00Z",
        unitPrice: "10",
        currency: "PLN",
        fxRateToBase: "1",
      }),
    ]);

    expect(formatQuantity(result.openQty)).toBe("3.00000000");
    expect(formatScale(result.costBasisBase, 2)).toBe("300.00");
    expect(formatScale(result.capitalRealizedPnlBase, 2)).toBe("35.00");
    expect(formatScale(result.dividendsGrossBase, 2)).toBe("50.00");
    expect(formatScale(result.whtBase, 2)).toBe("9.50");
    expect(formatScale(result.netDividendsBase, 2)).toBe("40.50");
    expect(formatScale(result.feesBase, 2)).toBe("10.00");
    expect(formatScale(result.realizedPnlBase, 2)).toBe("65.50");
  });

  it("clears remaining cost basis to exact zero on full position close after repeating division", () => {
    const result = replayAccountInstrumentLedger([
      makeEvent({
        id: "tx-1",
        type: "BUY",
        executedAt: "2026-11-01T10:00:00Z",
        quantity: "3",
        unitPrice: "33.33333333",
        fxRateToBase: "4.00",
      }),
      makeEvent({
        id: "tx-2",
        type: "BUY",
        executedAt: "2026-11-02T10:00:00Z",
        quantity: "0",
        unitPrice: "0",
      }).type === "BUY"
        ? makeEvent({
            id: "tx-2",
            type: "SELL",
            executedAt: "2026-11-05T10:00:00Z",
            quantity: "1",
            unitPrice: "40",
            fxRateToBase: "4.00",
          })
        : makeEvent({ id: "x", type: "FEE", executedAt: "2026-11-05T10:00:00Z" }),
      makeEvent({
        id: "tx-3",
        type: "SELL",
        executedAt: "2026-11-06T10:00:00Z",
        quantity: "2",
        unitPrice: "40",
        fxRateToBase: "4.00",
      }),
    ]);

    expect(result.openQty.isZero()).toBe(true);
    expect(result.costBasisNative.isZero()).toBe(true);
    expect(result.costBasisBase.isZero()).toBe(true);
    expect(result.avgCostNative.isZero()).toBe(true);
  });

  it("rejects chronological oversell (both appended and inserted out-of-order) with 422 OVERSELL_VIOLATION (AC-02)", () => {
    // Timeline: Nov 1 BUY 5, Nov 10 BUY 5, Nov 5 SELL 6 -> fails on Nov 5!
    const events: LedgerEventInput[] = [
      makeEvent({
        id: "tx-1",
        type: "BUY",
        executedAt: "2026-11-01T10:00:00Z",
        quantity: "5",
        unitPrice: "10",
      }),
      makeEvent({
        id: "tx-2",
        type: "BUY",
        executedAt: "2026-11-10T10:00:00Z",
        quantity: "5",
        unitPrice: "10",
      }),
      makeEvent({
        id: "tx-3",
        type: "SELL",
        executedAt: "2026-11-05T10:00:00Z",
        quantity: "6",
        unitPrice: "12",
      }),
    ];

    try {
      replayAccountInstrumentLedger(events);
      throw new Error("Expected OVERSELL_VIOLATION");
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).status).toBe(422);
      expect((err as ApiError).code).toBe("OVERSELL_VIOLATION");
    }
  });

  it("handles forward 4:1 SPLIT and reverse 1:10 SPLIT while preserving total cost basis (AC-03)", () => {
    const forward = replayAccountInstrumentLedger([
      makeEvent({
        id: "tx-1",
        type: "BUY",
        executedAt: "2026-11-01T10:00:00Z",
        quantity: "2",
        unitPrice: "500",
        fxRateToBase: "4.00",
      }),
      makeEvent({
        id: "tx-2",
        type: "SPLIT",
        executedAt: "2026-11-10T10:00:00Z",
        splitRatio: "4",
      }),
    ]);

    expect(formatQuantity(forward.openQty)).toBe("8.00000000");
    expect(formatScale(forward.avgCostNative, 2)).toBe("125.00");
    expect(formatScale(forward.costBasisNative, 2)).toBe("1000.00");
    expect(formatScale(forward.costBasisBase, 2)).toBe("4000.00");

    // Reverse split 1:10 (0.1) followed by partial sell
    const reverse = replayAccountInstrumentLedger([
      makeEvent({
        id: "tx-1",
        type: "BUY",
        executedAt: "2026-11-01T10:00:00Z",
        quantity: "100",
        unitPrice: "10",
        fxRateToBase: "4.00",
      }),
      makeEvent({
        id: "tx-2",
        type: "SPLIT",
        executedAt: "2026-11-10T10:00:00Z",
        splitRatio: "0.1",
      }),
      makeEvent({
        id: "tx-3",
        type: "SELL",
        executedAt: "2026-11-15T10:00:00Z",
        quantity: "4",
        unitPrice: "110",
        fxRateToBase: "4.00",
      }),
    ]);

    expect(formatQuantity(reverse.openQty)).toBe("6.00000000");
    expect(formatScale(reverse.avgCostNative, 2)).toBe("100.00");
    expect(formatScale(reverse.costBasisNative, 2)).toBe("600.00");
    expect(formatScale(reverse.capitalRealizedPnlNative, 2)).toBe("40.00");
  });

  it("rejects SPLIT when open quantity is zero at that timestamp (422)", () => {
    try {
      replayAccountInstrumentLedger([
        makeEvent({
          id: "tx-1",
          type: "SPLIT",
          executedAt: "2026-11-01T10:00:00Z",
          splitRatio: "4",
        }),
      ]);
      throw new Error("Expected SPLIT_WITHOUT_OPEN_POSITION");
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).status).toBe(422);
      expect((err as ApiError).code).toBe("SPLIT_WITHOUT_OPEN_POSITION");
    }
  });
});
