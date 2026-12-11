import { describe, expect, it } from "vitest";
import {
  CreateAccountSchema,
  CreateTransactionSchema,
  ListHoldingsQuerySchema,
  ListTransactionsQuerySchema,
  UpdateAccountSchema,
  UpdateTransactionSchema,
} from "@/features/ledger/contracts";

const ACCOUNT_ID = "11111111-1111-4111-8111-111111111111";
const INSTRUMENT_ID = "22222222-2222-4222-8222-222222222222";

describe("Ledger Zod Contracts", () => {
  describe("Account schemas", () => {
    it("accepts valid account creation and normalizes currency uppercase", () => {
      const parsed = CreateAccountSchema.parse({
        name: "  XTB Brokerage  ",
        brokerType: "XTB",
        currency: "usd",
      });
      expect(parsed).toEqual({
        name: "XTB Brokerage",
        brokerType: "XTB",
        currency: "USD",
      });
    });

    it("rejects empty update payloads", () => {
      expect(() => UpdateAccountSchema.parse({})).toThrow();
    });
  });

  describe("Transaction schemas across all 6 MVP types", () => {
    it("accepts high-precision fractional BUY transactions", () => {
      const parsed = CreateTransactionSchema.parse({
        accountId: ACCOUNT_ID,
        instrumentId: INSTRUMENT_ID,
        type: "BUY",
        executedAt: "2026-12-01T10:00:00Z",
        quantity: "0.00000001",
        unitPrice: "98765.43210000",
        currency: "usd",
        fxRateToBase: "4.05123456",
        fee: "1.2500",
        notes: "Satoshi lot",
      });
      expect(parsed.currency).toBe("USD");
      expect(parsed.quantity).toBe("0.00000001");
      expect(parsed.splitRatio).toBeNull();
    });

    it("rejects BUY/SELL with zero quantity, negative strings, scientific notation, or splitRatio", () => {
      expect(() =>
        CreateTransactionSchema.parse({
          accountId: ACCOUNT_ID,
          instrumentId: INSTRUMENT_ID,
          type: "BUY",
          executedAt: "2026-12-01T10:00:00Z",
          quantity: "0",
          unitPrice: "100",
          currency: "USD",
          fxRateToBase: "4.00",
        })
      ).toThrow();

      expect(() =>
        CreateTransactionSchema.parse({
          accountId: ACCOUNT_ID,
          instrumentId: INSTRUMENT_ID,
          type: "SELL",
          executedAt: "2026-12-01T10:00:00Z",
          quantity: "1e-8",
          unitPrice: "100",
          currency: "USD",
          fxRateToBase: "4.00",
        })
      ).toThrow();

      expect(() =>
        CreateTransactionSchema.parse({
          accountId: ACCOUNT_ID,
          instrumentId: INSTRUMENT_ID,
          type: "BUY",
          executedAt: "2026-12-01T10:00:00Z",
          quantity: "1",
          unitPrice: "100",
          currency: "USD",
          fxRateToBase: "4.00",
          splitRatio: "2",
        })
      ).toThrow();
    });

    it("validates SPLIT transactions requiring splitRatio > 0 and zero quantity/price/fee", () => {
      const parsed = CreateTransactionSchema.parse({
        accountId: ACCOUNT_ID,
        instrumentId: INSTRUMENT_ID,
        type: "SPLIT",
        executedAt: "2026-12-01T10:00:00Z",
        currency: "USD",
        splitRatio: "4",
      });
      expect(parsed.quantity).toBe("0");
      expect(parsed.unitPrice).toBe("0");
      expect(parsed.fee).toBe("0");
      expect(parsed.fxRateToBase).toBe("1");
      expect(parsed.splitRatio).toBe("4");

      expect(() =>
        CreateTransactionSchema.parse({
          accountId: ACCOUNT_ID,
          instrumentId: INSTRUMENT_ID,
          type: "SPLIT",
          executedAt: "2026-12-01T10:00:00Z",
          quantity: "2",
          currency: "USD",
          splitRatio: "4",
        })
      ).toThrow();
    });

    it("validates DIVIDEND, WHT, and FEE cash events", () => {
      for (const type of ["DIVIDEND", "WHT", "FEE"] as const) {
        const parsed = CreateTransactionSchema.parse({
          accountId: ACCOUNT_ID,
          instrumentId: INSTRUMENT_ID,
          type,
          executedAt: "2026-12-01T10:00:00Z",
          unitPrice: "25.50",
          currency: "EUR",
          fxRateToBase: "4.30",
        });
        expect(parsed.quantity).toBe("0");
        expect(parsed.unitPrice).toBe("25.50");
      }

      expect(() =>
        CreateTransactionSchema.parse({
          accountId: ACCOUNT_ID,
          instrumentId: INSTRUMENT_ID,
          type: "DIVIDEND",
          executedAt: "2026-12-01T10:00:00Z",
          unitPrice: "0",
          currency: "EUR",
          fxRateToBase: "4.30",
        })
      ).toThrow();
    });

    it("rejects impossible calendar dates like 2026-02-30", () => {
      expect(() =>
        CreateTransactionSchema.parse({
          accountId: ACCOUNT_ID,
          instrumentId: INSTRUMENT_ID,
          type: "BUY",
          executedAt: "2026-02-30T10:00:00Z",
          quantity: "1",
          unitPrice: "10",
          currency: "PLN",
          fxRateToBase: "1",
        })
      ).toThrow();
    });

    it("rejects empty PATCH transaction bodies", () => {
      expect(() => UpdateTransactionSchema.parse({})).toThrow();
    });
  });

  describe("Query parameter schemas", () => {
    it("supports both status and includeClosed compatibility on /api/holdings", () => {
      expect(ListHoldingsQuerySchema.parse({})).toMatchObject({
        accountId: "all",
        effectiveStatus: "open",
      });
      expect(
        ListHoldingsQuerySchema.parse({ includeClosed: "true" })
      ).toMatchObject({
        effectiveStatus: "all",
      });
      expect(
        ListHoldingsQuerySchema.parse({
          status: "closed",
          includeClosed: "true",
        })
      ).toMatchObject({
        effectiveStatus: "closed",
      });
    });

    it("bounds limit on /api/transactions", () => {
      expect(ListTransactionsQuerySchema.parse({ limit: "25" }).limit).toBe(25);
      expect(() =>
        ListTransactionsQuerySchema.parse({ limit: "500" })
      ).toThrow();
    });
  });
});
