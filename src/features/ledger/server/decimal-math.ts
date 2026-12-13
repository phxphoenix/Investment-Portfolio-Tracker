import Decimal from "decimal.js";

/**
 * Fixed-point arbitrary-precision decimal configuration (ADR-0003).
 * Never perform financial arithmetic using IEEE-754 number floats.
 */
export const LedgerDecimal = Decimal.clone({
  precision: 28,
  rounding: Decimal.ROUND_HALF_UP,
  toExpNeg: -20,
  toExpPos: 30,
});

export type LedgerDecimalValue = Decimal;

export const ZERO = new LedgerDecimal(0);
export const ONE = new LedgerDecimal(1);
export const HUNDRED = new LedgerDecimal(100);

export function toDecimal(value: Decimal.Value): LedgerDecimalValue {
  if (typeof value === "number" && !Number.isFinite(value)) {
    throw new Error("Non-finite numeric value provided to decimal engine");
  }
  return new LedgerDecimal(value);
}

export function normalizeNegativeZeroString(formatted: string): string {
  if (/^-0(\.0+)?$/.test(formatted)) {
    return formatted.slice(1);
  }
  return formatted;
}

export function formatScale(value: Decimal.Value, scale: number): string {
  const dec = value instanceof LedgerDecimal ? value : toDecimal(value);
  return normalizeNegativeZeroString(
    dec.toFixed(scale, LedgerDecimal.ROUND_HALF_UP)
  );
}

/**
 * Format quantities at 8..10 decimal places without scientific notation,
 * preserving full 10dp fractional crypto/share precision (`NUMERIC(20,10)`).
 */
export function formatQuantity(value: Decimal.Value): string {
  const fixed10 = formatScale(value, 10);
  if (fixed10.endsWith("00")) {
    return fixed10.slice(0, -2);
  }
  if (fixed10.endsWith("0")) {
    return fixed10.slice(0, -1);
  }
  return fixed10;
}

export interface UnrealizedPnlInput {
  quantity: LedgerDecimalValue;
  costBasisNative: LedgerDecimalValue;
  costBasisBase: LedgerDecimalValue;
  currentPriceNative: LedgerDecimalValue;
  currentFxRate: LedgerDecimalValue;
}

export interface UnrealizedPnlDecomposition {
  marketValueNative: LedgerDecimalValue;
  marketValueBase: LedgerDecimalValue;
  avgFxRate: LedgerDecimalValue;
  priceReturnBase: LedgerDecimalValue;
  fxImpactBase: LedgerDecimalValue;
  totalUnrealizedBase: LedgerDecimalValue;
  priceReturnPct: LedgerDecimalValue | null;
  fxImpactPct: LedgerDecimalValue | null;
  totalUnrealizedPct: LedgerDecimalValue | null;
}

/**
 * Exact P&L Decomposition Identity (AC-05 / ADR-0003):
 *   Price Return (Base) = (V_native - B_native) * FX_avg
 *   FX Impact (Base)    = V_native * (FX_now - FX_avg)
 *   Total Unrealized    = Price Return + FX Impact = V_base - B_base
 */
export function computeUnrealizedPnlDecomposition(
  input: UnrealizedPnlInput
): UnrealizedPnlDecomposition {
  const {
    quantity,
    costBasisNative,
    costBasisBase,
    currentPriceNative,
    currentFxRate,
  } = input;

  if (quantity.lte(ZERO)) {
    return {
      marketValueNative: ZERO,
      marketValueBase: ZERO,
      avgFxRate: currentFxRate,
      priceReturnBase: ZERO,
      fxImpactBase: ZERO,
      totalUnrealizedBase: ZERO,
      priceReturnPct: null,
      fxImpactPct: null,
      totalUnrealizedPct: null,
    };
  }

  const marketValueNative = quantity.mul(currentPriceNative);
  const marketValueBase = marketValueNative.mul(currentFxRate);

  if (costBasisNative.lte(ZERO)) {
    return {
      marketValueNative,
      marketValueBase,
      avgFxRate: currentFxRate,
      priceReturnBase: marketValueBase,
      fxImpactBase: ZERO,
      totalUnrealizedBase: marketValueBase,
      priceReturnPct: null,
      fxImpactPct: null,
      totalUnrealizedPct: null,
    };
  }

  const avgFxRate = costBasisBase.div(costBasisNative);
  const priceReturnBase = marketValueNative.minus(costBasisNative).mul(avgFxRate);
  const fxImpactBase = marketValueNative.mul(currentFxRate.minus(avgFxRate));
  const totalUnrealizedBase = marketValueBase.minus(costBasisBase);

  const hasPositiveBaseCost = costBasisBase.gt(ZERO);

  return {
    marketValueNative,
    marketValueBase,
    avgFxRate,
    priceReturnBase,
    fxImpactBase,
    totalUnrealizedBase,
    priceReturnPct: hasPositiveBaseCost
      ? priceReturnBase.div(costBasisBase).mul(HUNDRED)
      : null,
    fxImpactPct: hasPositiveBaseCost
      ? fxImpactBase.div(costBasisBase).mul(HUNDRED)
      : null,
    totalUnrealizedPct: hasPositiveBaseCost
      ? totalUnrealizedBase.div(costBasisBase).mul(HUNDRED)
      : null,
  };
}
