import {
  formatQuantity,
  type LedgerDecimalValue,
  ONE,
  toDecimal,
  ZERO,
} from "@/features/ledger/server/decimal-math";
import { ApiError } from "@/lib/api-error";
import type { TransactionType } from "@/lib/contracts/common";

export interface LedgerEventInput {
  id: string;
  accountId: string;
  instrumentId: string;
  type: TransactionType;
  executedAt: Date | string;
  createdAt?: Date | string;
  quantity: string;
  unitPrice: string;
  currency: string;
  fxRateToBase: string;
  fee: string;
  splitRatio: string | null;
}

export interface LotReplayResult {
  accountId: string;
  instrumentId: string;
  currency: string;
  openQty: LedgerDecimalValue;
  costBasisNative: LedgerDecimalValue;
  costBasisBase: LedgerDecimalValue;
  avgCostNative: LedgerDecimalValue;
  avgCostBase: LedgerDecimalValue;
  avgFxRate: LedgerDecimalValue;
  capitalRealizedPnlNative: LedgerDecimalValue;
  capitalRealizedPnlBase: LedgerDecimalValue;
  dividendsGrossNative: LedgerDecimalValue;
  dividendsGrossBase: LedgerDecimalValue;
  whtNative: LedgerDecimalValue;
  whtBase: LedgerDecimalValue;
  netDividendsNative: LedgerDecimalValue;
  netDividendsBase: LedgerDecimalValue;
  feesNative: LedgerDecimalValue;
  feesBase: LedgerDecimalValue;
  tradingFeesNative: LedgerDecimalValue;
  tradingFeesBase: LedgerDecimalValue;
  realizedPnlNative: LedgerDecimalValue;
  realizedPnlBase: LedgerDecimalValue;
  lastTransactionPriceNative: LedgerDecimalValue | null;
  lastTransactionFxRate: LedgerDecimalValue | null;
  transactionCount: number;
}

function toEpochMs(value: Date | string | undefined): number {
  if (!value) return 0;
  return value instanceof Date ? value.getTime() : new Date(value).getTime();
}

export function compareLedgerEvents(
  a: LedgerEventInput,
  b: LedgerEventInput
): number {
  const executedDiff = toEpochMs(a.executedAt) - toEpochMs(b.executedAt);
  if (executedDiff !== 0) return executedDiff;

  const createdDiff = toEpochMs(a.createdAt) - toEpochMs(b.createdAt);
  if (createdDiff !== 0) return createdDiff;

  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
}

/**
 * Deterministic chronological replay for a single (accountId, instrumentId) bucket.
 * Enforces oversell protection (422 OVERSELL_VIOLATION) and valid SPLIT timelines.
 */
export function replayAccountInstrumentLedger(
  events: readonly LedgerEventInput[]
): LotReplayResult {
  const sorted = [...events].sort(compareLedgerEvents);
  const first = sorted[0];

  let openQty = ZERO;
  let costBasisNative = ZERO;
  let costBasisBase = ZERO;
  let capitalRealizedPnlNative = ZERO;
  let capitalRealizedPnlBase = ZERO;
  let dividendsGrossNative = ZERO;
  let dividendsGrossBase = ZERO;
  let whtNative = ZERO;
  let whtBase = ZERO;
  let feesNative = ZERO;
  let feesBase = ZERO;
  let tradingFeesNative = ZERO;
  let tradingFeesBase = ZERO;
  let lastTransactionPriceNative: LedgerDecimalValue | null = null;
  let lastTransactionFxRate: LedgerDecimalValue | null = null;

  for (const ev of sorted) {
    const qty = toDecimal(ev.quantity);
    const unitPrice = toDecimal(ev.unitPrice);
    const fxRate = toDecimal(ev.fxRateToBase);
    const fee = toDecimal(ev.fee);

    switch (ev.type) {
      case "BUY": {
        const txCostNative = qty.mul(unitPrice).plus(fee);
        const txCostBase = txCostNative.mul(fxRate);
        openQty = openQty.plus(qty);
        costBasisNative = costBasisNative.plus(txCostNative);
        costBasisBase = costBasisBase.plus(txCostBase);
        tradingFeesNative = tradingFeesNative.plus(fee);
        tradingFeesBase = tradingFeesBase.plus(fee.mul(fxRate));
        lastTransactionPriceNative = unitPrice;
        lastTransactionFxRate = fxRate;
        break;
      }

      case "SELL": {
        if (qty.gt(openQty)) {
          const isoAt = new Date(toEpochMs(ev.executedAt)).toISOString();
          throw new ApiError({
            status: 422,
            code: "OVERSELL_VIOLATION",
            title: "Insufficient Open Position",
            detail: `Cannot sell ${formatQuantity(qty)} units at ${isoAt}; only ${formatQuantity(openQty)} units are open in this account.`,
            errors: [
              {
                pointer: "/quantity",
                code: "OVERSELL_VIOLATION",
                message: `Sell quantity ${formatQuantity(qty)} exceeds available open quantity ${formatQuantity(openQty)}.`,
              },
            ],
          });
        }

        const isFullClose = qty.eq(openQty);
        const avgNative = openQty.gt(ZERO) ? costBasisNative.div(openQty) : ZERO;
        const avgBase = openQty.gt(ZERO) ? costBasisBase.div(openQty) : ZERO;

        const soldCostNative = isFullClose ? costBasisNative : qty.mul(avgNative);
        const soldCostBase = isFullClose ? costBasisBase : qty.mul(avgBase);

        const proceedsNative = qty.mul(unitPrice).minus(fee);
        const proceedsBase = proceedsNative.mul(fxRate);

        capitalRealizedPnlNative = capitalRealizedPnlNative.plus(
          proceedsNative.minus(soldCostNative)
        );
        capitalRealizedPnlBase = capitalRealizedPnlBase.plus(
          proceedsBase.minus(soldCostBase)
        );

        openQty = isFullClose ? ZERO : openQty.minus(qty);
        costBasisNative = isFullClose
          ? ZERO
          : costBasisNative.minus(soldCostNative);
        costBasisBase = isFullClose ? ZERO : costBasisBase.minus(soldCostBase);
        tradingFeesNative = tradingFeesNative.plus(fee);
        tradingFeesBase = tradingFeesBase.plus(fee.mul(fxRate));
        lastTransactionPriceNative = unitPrice;
        lastTransactionFxRate = fxRate;
        break;
      }

      case "SPLIT": {
        const ratio = ev.splitRatio ? toDecimal(ev.splitRatio) : ZERO;
        if (ratio.lte(ZERO)) {
          throw new ApiError({
            status: 422,
            code: "INVALID_SPLIT_RATIO",
            title: "Invalid Split Ratio",
            detail: "Split ratio must be greater than zero.",
            errors: [
              {
                pointer: "/splitRatio",
                code: "INVALID_SPLIT_RATIO",
                message: "Split ratio must be greater than zero.",
              },
            ],
          });
        }
        if (openQty.lte(ZERO)) {
          const isoAt = new Date(toEpochMs(ev.executedAt)).toISOString();
          throw new ApiError({
            status: 422,
            code: "SPLIT_WITHOUT_OPEN_POSITION",
            title: "Invalid Split Timeline",
            detail: `Cannot apply SPLIT at ${isoAt} when open quantity in this account is zero.`,
            errors: [
              {
                pointer: "/executedAt",
                code: "SPLIT_WITHOUT_OPEN_POSITION",
                message:
                  "A corporate split requires a positive open position at that timestamp.",
              },
            ],
          });
        }
        openQty = openQty.mul(ratio);
        break;
      }

      case "DIVIDEND": {
        dividendsGrossNative = dividendsGrossNative.plus(unitPrice);
        dividendsGrossBase = dividendsGrossBase.plus(unitPrice.mul(fxRate));
        if (fee.gt(ZERO)) {
          feesNative = feesNative.plus(fee);
          feesBase = feesBase.plus(fee.mul(fxRate));
        }
        lastTransactionFxRate = fxRate;
        break;
      }

      case "WHT": {
        whtNative = whtNative.plus(unitPrice);
        whtBase = whtBase.plus(unitPrice.mul(fxRate));
        lastTransactionFxRate = fxRate;
        break;
      }

      case "FEE": {
        feesNative = feesNative.plus(unitPrice);
        feesBase = feesBase.plus(unitPrice.mul(fxRate));
        lastTransactionFxRate = fxRate;
        break;
      }
    }
  }

  const avgCostNative = openQty.gt(ZERO) ? costBasisNative.div(openQty) : ZERO;
  const avgCostBase = openQty.gt(ZERO) ? costBasisBase.div(openQty) : ZERO;
  const avgFxRate = costBasisNative.gt(ZERO)
    ? costBasisBase.div(costBasisNative)
    : (lastTransactionFxRate ?? ONE);
  const netDividendsNative = dividendsGrossNative.minus(whtNative);
  const netDividendsBase = dividendsGrossBase.minus(whtBase);
  const realizedPnlNative = capitalRealizedPnlNative
    .plus(netDividendsNative)
    .minus(feesNative);
  const realizedPnlBase = capitalRealizedPnlBase
    .plus(netDividendsBase)
    .minus(feesBase);

  return {
    accountId: first?.accountId ?? "",
    instrumentId: first?.instrumentId ?? "",
    currency: first?.currency ?? "",
    openQty,
    costBasisNative,
    costBasisBase,
    avgCostNative,
    avgCostBase,
    avgFxRate,
    capitalRealizedPnlNative,
    capitalRealizedPnlBase,
    dividendsGrossNative,
    dividendsGrossBase,
    whtNative,
    whtBase,
    netDividendsNative,
    netDividendsBase,
    feesNative,
    feesBase,
    tradingFeesNative,
    tradingFeesBase,
    realizedPnlNative,
    realizedPnlBase,
    lastTransactionPriceNative,
    lastTransactionFxRate,
    transactionCount: sorted.length,
  };
}
