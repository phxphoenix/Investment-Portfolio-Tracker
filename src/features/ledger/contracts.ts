import { z } from "zod";
import { toDecimal, ZERO } from "@/features/ledger/server/decimal-math";
import {
  type AssetClass,
  AssetClassSchema,
  type BrokerType,
  BrokerTypeSchema,
  CurrencyCodeSchema,
  type MarketMic,
  MarketMicSchema,
  type TagColorToken,
  type TransactionType,
  TransactionTypeSchema,
  UuidSchema,
} from "@/lib/contracts/common";

const ISO_TIMESTAMP_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

function isValidIsoTimestamp(raw: string): boolean {
  const match = ISO_TIMESTAMP_PATTERN.exec(raw.trim());
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = match[4] !== undefined ? Number(match[4]) : 0;
  const minute = match[5] !== undefined ? Number(match[5]) : 0;
  const second = match[6] !== undefined ? Number(match[6]) : 0;

  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  if (hour > 23 || minute > 59 || second > 59) return false;

  // Verify exact Gregorian calendar date without Date rollover (e.g. Feb 30)
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return false;
  }

  return !Number.isNaN(Date.parse(raw.trim()));
}

export const IsoTimestampStringSchema = z
  .string()
  .trim()
  .refine(isValidIsoTimestamp, "Must be a valid ISO-8601 date or timestamp");

export function createDecimalScaleSchema(
  maxDecimals: number,
  options?: { positive?: boolean }
) {
  const pattern = new RegExp(`^\\d+(\\.\\d{1,${maxDecimals}})?$`);
  return z
    .string()
    .trim()
    .regex(
      pattern,
      `Must be a non-negative decimal string with at most ${maxDecimals} decimal places`
    )
    .refine(
      (val) => {
        try {
          const dec = toDecimal(val);
          return options?.positive ? dec.gt(ZERO) : dec.gte(ZERO);
        } catch {
          return false;
        }
      },
      options?.positive
        ? "Must be greater than zero"
        : "Must be zero or greater"
    );
}

export const QuantityDecimalSchema = createDecimalScaleSchema(10);
export const UnitPriceDecimalSchema = createDecimalScaleSchema(8);
export const FxRateDecimalSchema = createDecimalScaleSchema(8, {
  positive: true,
});
export const FeeDecimalSchema = createDecimalScaleSchema(4);
export const SplitRatioDecimalSchema = createDecimalScaleSchema(8, {
  positive: true,
});

// Accounts
export const CreateAccountSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Account name is required")
    .max(80, "Account name must be at most 80 characters"),
  brokerType: BrokerTypeSchema,
  currency: CurrencyCodeSchema.default("PLN"),
});
export type CreateAccountInput = z.infer<typeof CreateAccountSchema>;

export const UpdateAccountSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Account name is required")
      .max(80, "Account name must be at most 80 characters")
      .optional(),
    brokerType: BrokerTypeSchema.optional(),
    currency: CurrencyCodeSchema.optional(),
  })
  .refine(
    (data) =>
      data.name !== undefined ||
      data.brokerType !== undefined ||
      data.currency !== undefined,
    { message: "At least one account field must be provided" }
  );
export type UpdateAccountInput = z.infer<typeof UpdateAccountSchema>;

export interface AccountDto {
  id: string;
  name: string;
  brokerType: BrokerType;
  currency: string;
  transactionCount: number;
  createdAt: string;
  updatedAt: string;
}

// Transactions
export interface NormalizedTransactionFields {
  accountId: string;
  instrumentId: string;
  type: TransactionType;
  executedAt: string;
  quantity: string;
  unitPrice: string;
  currency: string;
  fxRateToBase: string;
  fee: string;
  splitRatio: string | null;
  importHash?: string | null;
  notes?: string | null;
}

export const RawTransactionFieldsSchema = z.object({
  accountId: UuidSchema,
  instrumentId: UuidSchema,
  type: TransactionTypeSchema,
  executedAt: IsoTimestampStringSchema,
  quantity: QuantityDecimalSchema.optional(),
  unitPrice: UnitPriceDecimalSchema.optional(),
  currency: CurrencyCodeSchema,
  fxRateToBase: FxRateDecimalSchema.optional(),
  fee: FeeDecimalSchema.optional(),
  splitRatio: SplitRatioDecimalSchema.nullable().optional(),
  importHash: z.string().trim().min(1).max(128).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});

export function validateAndNormalizeTransactionFields(
  input: z.infer<typeof RawTransactionFieldsSchema>,
  ctx: z.RefinementCtx
): NormalizedTransactionFields {
  const quantity = input.quantity ?? "0";
  const unitPrice = input.unitPrice ?? "0";
  const fee = input.fee ?? "0";
  const splitRatio = input.splitRatio ?? null;
  const fxRateToBase =
    input.fxRateToBase ?? (input.type === "SPLIT" ? "1" : undefined);

  const qtyDec = toDecimal(quantity);
  const priceDec = toDecimal(unitPrice);
  const feeDec = toDecimal(fee);

  if (!fxRateToBase) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["fxRateToBase"],
      message: "fxRateToBase is required for this transaction type",
    });
  }

  if (input.type === "BUY" || input.type === "SELL") {
    if (!qtyDec.gt(ZERO)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["quantity"],
        message: `${input.type} transactions require quantity greater than zero`,
      });
    }
    if (input.unitPrice === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["unitPrice"],
        message: `${input.type} transactions require unitPrice`,
      });
    }
    if (splitRatio !== null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["splitRatio"],
        message: `splitRatio is only valid for SPLIT transactions`,
      });
    }
  } else if (input.type === "SPLIT") {
    if (!qtyDec.isZero()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["quantity"],
        message: "SPLIT transactions must have quantity equal to 0",
      });
    }
    if (!priceDec.isZero()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["unitPrice"],
        message: "SPLIT transactions must have unitPrice equal to 0",
      });
    }
    if (!feeDec.isZero()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["fee"],
        message: "SPLIT transactions must have fee equal to 0",
      });
    }
    if (!splitRatio) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["splitRatio"],
        message: "SPLIT transactions require a positive splitRatio",
      });
    }
  } else {
    // DIVIDEND, WHT, FEE
    if (!qtyDec.isZero()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["quantity"],
        message: `${input.type} transactions must have quantity equal to 0`,
      });
    }
    if (!priceDec.gt(ZERO)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["unitPrice"],
        message: `${input.type} transactions require cash amount (unitPrice) greater than zero`,
      });
    }
    if ((input.type === "FEE" || input.type === "WHT") && !feeDec.isZero()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["fee"],
        message: `${input.type} transactions record their amount in unitPrice and must have fee equal to 0`,
      });
    }
    if (splitRatio !== null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["splitRatio"],
        message: `splitRatio is only valid for SPLIT transactions`,
      });
    }
  }

  return {
    accountId: input.accountId,
    instrumentId: input.instrumentId,
    type: input.type,
    executedAt: new Date(input.executedAt).toISOString(),
    quantity,
    unitPrice,
    currency: input.currency,
    fxRateToBase: fxRateToBase ?? "1",
    fee,
    splitRatio,
    importHash: input.importHash,
    notes: input.notes ?? null,
  };
}

export const CreateTransactionSchema = RawTransactionFieldsSchema.superRefine(
  (input, ctx) => {
    validateAndNormalizeTransactionFields(input, ctx);
  }
).transform((input) => {
  // Run after superRefine passes
  const dummyIssues: z.RefinementCtx = {
    addIssue: () => {},
    path: [],
  } as unknown as z.RefinementCtx;
  return validateAndNormalizeTransactionFields(input, dummyIssues);
});
export type CreateTransactionInput = z.infer<typeof CreateTransactionSchema>;

export const UpdateTransactionSchema = RawTransactionFieldsSchema.partial()
  .refine(
    (data) =>
      data.accountId !== undefined ||
      data.instrumentId !== undefined ||
      data.type !== undefined ||
      data.executedAt !== undefined ||
      data.quantity !== undefined ||
      data.unitPrice !== undefined ||
      data.currency !== undefined ||
      data.fxRateToBase !== undefined ||
      data.fee !== undefined ||
      data.splitRatio !== undefined ||
      data.notes !== undefined,
    { message: "At least one transaction field must be provided" }
  );
export type UpdateTransactionInput = z.infer<typeof UpdateTransactionSchema>;

export const ListTransactionsQuerySchema = z.object({
  accountId: z.union([z.literal("all"), UuidSchema]).optional(),
  instrumentId: UuidSchema.optional(),
  type: TransactionTypeSchema.optional(),
  from: IsoTimestampStringSchema.optional(),
  to: IsoTimestampStringSchema.optional(),
  q: z.string().trim().max(100).optional(),
  cursor: z.string().trim().max(512).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type ListTransactionsQuery = z.infer<typeof ListTransactionsQuerySchema>;

export const ListHoldingsQuerySchema = z
  .object({
    accountId: z.union([z.literal("all"), UuidSchema]).optional().default("all"),
    status: z.enum(["open", "closed", "all"]).optional(),
    includeClosed: z.enum(["true", "false"]).optional(),
    assetClass: AssetClassSchema.optional(),
    mic: MarketMicSchema.optional(),
    exposureRegion: z.string().trim().min(1).max(80).optional(),
    currency: CurrencyCodeSchema.optional(),
    tagId: UuidSchema.optional(),
  })
  .transform((raw) => {
    const effectiveStatus: "open" | "closed" | "all" =
      raw.status ?? (raw.includeClosed === "true" ? "all" : "open");
    return {
      ...raw,
      effectiveStatus,
    };
  });
export type ListHoldingsQuery = z.infer<typeof ListHoldingsQuerySchema>;

export interface TransactionDto {
  id: string;
  accountId: string;
  accountName: string;
  accountBrokerType: BrokerType;
  instrumentId: string;
  instrumentTicker: string;
  instrumentIsin: string | null;
  instrumentMic: MarketMic;
  instrumentName: string;
  type: TransactionType;
  executedAt: string;
  quantity: string;
  unitPrice: string;
  currency: string;
  fxRateToBase: string;
  fee: string;
  splitRatio: string | null;
  importHash: string | null;
  notes: string | null;
  totalNative: string;
  totalBase: string;
  createdAt: string;
  updatedAt: string;
}

export interface HoldingAccountSliceDto {
  accountId: string;
  accountName: string;
  brokerType: BrokerType;
  quantity: string;
  avgCostNative: string;
  avgCostBase: string;
  costBasisNative: string;
  costBasisBase: string;
  marketValueNative: string;
  marketValueBase: string;
  unrealizedPriceReturnBase: string;
  unrealizedFxImpactBase: string;
  unrealizedTotalPnlBase: string;
  realizedPnlBase: string;
  capitalRealizedPnlBase: string;
  dividendsGrossBase: string;
  whtBase: string;
  netDividendsBase: string;
  feesBase: string;
}

export interface HoldingDto {
  instrumentId: string;
  ticker: string;
  isin: string | null;
  mic: MarketMic;
  name: string;
  displayName: string;
  assetClass: AssetClass;
  effectiveAssetClass: AssetClass;
  listingCountry: string;
  exposureRegion: string;
  effectiveExposureRegion: string;
  currency: string;
  status: "OPEN" | "CLOSED";
  quantity: string;
  avgCostNative: string;
  avgCostBase: string;
  avgFxRate: string;
  costBasisNative: string;
  costBasisBase: string;
  currentPriceNative: string | null;
  valuationPriceNative: string;
  currentFxRate: string;
  marketValueNative: string;
  marketValueBase: string;
  unrealizedPriceReturnBase: string;
  unrealizedFxImpactBase: string;
  unrealizedTotalPnlBase: string;
  unrealizedPriceReturnPct: string | null;
  unrealizedFxImpactPct: string | null;
  unrealizedTotalPnlPct: string | null;
  realizedPnlBase: string;
  capitalRealizedPnlBase: string;
  dividendsGrossBase: string;
  whtBase: string;
  netDividendsBase: string;
  feesBase: string;
  tradingFeesBase: string;
  weightPct: string;
  valuationSource: "MARKET_QUOTE" | "COST_FALLBACK";
  quoteStatus: "fresh" | "stale" | "missing";
  quoteAsOf: string | null;
  quoteSource: string | null;
  previousCloseNative: string | null;
  dailyChangePct: string | null;
  fxStatus: "peg" | "fresh" | "stale" | "missing";
  fxAsOf: string | null;
  fxSource: string | null;
  isStale: boolean;
  tags: Array<{ id: string; name: string; colorToken: TagColorToken }>;
  accounts: HoldingAccountSliceDto[];
}

export interface HoldingsSummaryResponseDto {
  baseCurrency: string;
  accountId: string;
  status: "open" | "closed" | "all";
  totalMarketValueBase: string;
  totalCostBasisBase: string;
  totalUnrealizedPnlBase: string;
  totalUnrealizedPriceReturnBase: string;
  totalUnrealizedFxImpactBase: string;
  totalRealizedPnlBase: string;
  totalNetDividendsBase: string;
  hasStaleData: boolean;
  staleCount: number;
  items: HoldingDto[];
}
