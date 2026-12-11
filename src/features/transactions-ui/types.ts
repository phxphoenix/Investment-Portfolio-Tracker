import type {
  AccountDto,
  TransactionDto,
} from "@/features/ledger/contracts";
import type {
  MarketMic,
  TransactionType,
} from "@/lib/contracts/common";

export const TRANSACTION_TYPES: readonly TransactionType[] = [
  "BUY",
  "SELL",
  "DIVIDEND",
  "WHT",
  "FEE",
  "SPLIT",
] as const;

export const COMMON_CURRENCIES = [
  "PLN",
  "USD",
  "EUR",
  "GBP",
  "CHF",
  "JPY",
  "CAD",
] as const;

export interface InstrumentOption {
  id: string;
  ticker: string;
  isin: string | null;
  mic: MarketMic;
  name: string;
  currency: string;
}

export interface LedgerListResponse {
  items: TransactionDto[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface LedgerFilters {
  accountId: string;
  type: TransactionType | "ALL";
  q: string;
  from: string;
  to: string;
}

export interface TransactionFormState {
  accountId: string;
  instrumentId: string;
  type: TransactionType;
  executedAt: string;
  quantity: string;
  unitPrice: string;
  currency: string;
  fxRateToBase: string;
  fee: string;
  splitRatio: string;
  notes: string;
}

export interface ApiProblemFieldError {
  pointer: string;
  code: string;
  message: string;
}

export interface ApiProblemDetails {
  status: number;
  code: string;
  title: string;
  detail: string;
  errors?: ApiProblemFieldError[];
}

export type BadgeVariant = "ok" | "warn" | "err" | "neutral";

export function getTransactionBadgeVariant(type: TransactionType): BadgeVariant {
  switch (type) {
    case "BUY":
    case "DIVIDEND":
      return "ok";
    case "SELL":
      return "err";
    case "SPLIT":
    case "WHT":
    case "FEE":
      return "warn";
  }
}

export function formatUtcDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(date.getUTCDate()).padStart(2, "0");
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const min = String(date.getUTCMinutes()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

export function isoToUtcDateTimeLocal(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return new Date().toISOString().slice(0, 16);
  }
  return date.toISOString().slice(0, 16);
}

export function utcDateTimeLocalToIso(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return new Date().toISOString();
  if (trimmed.endsWith("Z") || /[+-]\d{2}:?\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(trimmed)) {
    return `${trimmed}:00.000Z`;
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(trimmed)) {
    return `${trimmed}.000Z`;
  }
  return trimmed;
}

export function extractIsoDate(dateTimeLocal: string): string | null {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(dateTimeLocal.trim());
  return match?.[1] ?? null;
}

export function formatSplitRatio(ratio: string | null): string {
  if (!ratio) return "—";
  const normalized = ratio.replace(/(\.\d*?[1-9])0+$|\.0+$/, "$1");
  return `${normalized} : 1`;
}

export function formatTotalDisplay(tx: TransactionDto): {
  amount: string;
  signed: boolean;
} {
  if (tx.type === "DIVIDEND") {
    return { amount: `+${tx.totalBase}`, signed: true };
  }
  if (tx.type === "WHT" || tx.type === "FEE") {
    return { amount: `-${tx.totalBase}`, signed: true };
  }
  return { amount: tx.totalBase, signed: false };
}

export function buildDefaultFormState(
  accounts: AccountDto[],
  instruments: InstrumentOption[],
  initial?: TransactionDto | null
): TransactionFormState {
  if (initial) {
    return {
      accountId: initial.accountId,
      instrumentId: initial.instrumentId,
      type: initial.type,
      executedAt: isoToUtcDateTimeLocal(initial.executedAt),
      quantity: initial.type === "BUY" || initial.type === "SELL" ? initial.quantity : "0",
      unitPrice: initial.type === "SPLIT" ? "0" : initial.unitPrice,
      currency: initial.currency,
      fxRateToBase: initial.fxRateToBase,
      fee: initial.fee,
      splitRatio: initial.splitRatio ?? "",
      notes: initial.notes ?? "",
    };
  }

  const defaultAccount = accounts[0]?.id ?? "";
  const defaultInstrument = instruments[0];
  const defaultCurrency = defaultInstrument?.currency ?? "PLN";

  return {
    accountId: defaultAccount,
    instrumentId: defaultInstrument?.id ?? "",
    type: "BUY",
    executedAt: isoToUtcDateTimeLocal(new Date().toISOString()),
    quantity: "",
    unitPrice: "",
    currency: defaultCurrency,
    fxRateToBase: defaultCurrency === "PLN" ? "1.0000" : "",
    fee: "0",
    splitRatio: "",
    notes: "",
  };
}

const NON_NEGATIVE_DECIMAL_10 = /^\d+(\.\d{1,10})?$/;
const NON_NEGATIVE_DECIMAL_8 = /^\d+(\.\d{1,8})?$/;
const NON_NEGATIVE_DECIMAL_4 = /^\d+(\.\d{1,4})?$/;

function isPositiveDecimalString(value: string, pattern: RegExp): boolean {
  const trimmed = value.trim();
  if (!pattern.test(trimmed)) return false;
  return Number(trimmed) > 0;
}

export function validateTransactionForm(
  state: TransactionFormState
): Record<string, string> {
  const errors: Record<string, string> = {};

  if (!state.accountId) {
    errors.accountId = "Please select a logical account.";
  }
  if (!state.instrumentId) {
    errors.instrumentId = "Please select an instrument.";
  }
  if (!extractIsoDate(state.executedAt)) {
    errors.executedAt = "Execution date and time (UTC) is required.";
  }
  if (!/^[A-Z]{3}$/.test(state.currency.trim().toUpperCase())) {
    errors.currency = "Currency must be a 3-letter ISO code (e.g. PLN, USD, EUR).";
  }

  if (state.type === "BUY" || state.type === "SELL") {
    if (!isPositiveDecimalString(state.quantity, NON_NEGATIVE_DECIMAL_10)) {
      errors.quantity = "Enter a positive quantity (up to 10 decimal places).";
    }
    if (!NON_NEGATIVE_DECIMAL_8.test(state.unitPrice.trim())) {
      errors.unitPrice = "Enter a non-negative unit price (up to 8 decimal places).";
    }
    if (!isPositiveDecimalString(state.fxRateToBase, NON_NEGATIVE_DECIMAL_8)) {
      errors.fxRateToBase = "Enter a positive FX rate to PLN.";
    }
    if (state.fee.trim() !== "" && !NON_NEGATIVE_DECIMAL_4.test(state.fee.trim())) {
      errors.fee = "Fee must be a non-negative number (up to 4 decimal places).";
    }
  } else if (state.type === "SPLIT") {
    if (!isPositiveDecimalString(state.splitRatio, NON_NEGATIVE_DECIMAL_8)) {
      errors.splitRatio = "Enter a positive split ratio (e.g. 4 for a 4:1 split).";
    }
  } else {
    // DIVIDEND, WHT, FEE
    if (!isPositiveDecimalString(state.unitPrice, NON_NEGATIVE_DECIMAL_8)) {
      errors.unitPrice = `Enter a positive ${state.type} cash amount.`;
    }
    if (!isPositiveDecimalString(state.fxRateToBase, NON_NEGATIVE_DECIMAL_8)) {
      errors.fxRateToBase = "Enter a positive FX rate to PLN.";
    }
    if (
      state.type === "DIVIDEND" &&
      state.fee.trim() !== "" &&
      !NON_NEGATIVE_DECIMAL_4.test(state.fee.trim())
    ) {
      errors.fee = "Fee must be a non-negative number (up to 4 decimal places).";
    }
  }

  return errors;
}

export function buildTransactionPayload(state: TransactionFormState) {
  const base = {
    accountId: state.accountId,
    instrumentId: state.instrumentId,
    type: state.type,
    executedAt: utcDateTimeLocalToIso(state.executedAt),
    currency: state.currency.trim().toUpperCase(),
    notes: state.notes.trim() ? state.notes.trim() : null,
  };

  if (state.type === "SPLIT") {
    return {
      ...base,
      quantity: "0",
      unitPrice: "0",
      fxRateToBase: "1",
      fee: "0",
      splitRatio: state.splitRatio.trim(),
    };
  }

  if (state.type === "BUY" || state.type === "SELL") {
    return {
      ...base,
      quantity: state.quantity.trim(),
      unitPrice: state.unitPrice.trim(),
      fxRateToBase: state.fxRateToBase.trim(),
      fee: state.fee.trim() || "0",
      splitRatio: null,
    };
  }

  // DIVIDEND, WHT, FEE
  return {
    ...base,
    quantity: "0",
    unitPrice: state.unitPrice.trim(),
    fxRateToBase: state.fxRateToBase.trim(),
    fee: state.type === "DIVIDEND" ? state.fee.trim() || "0" : "0",
    splitRatio: null,
  };
}

export async function parseProblemDetails(
  response: Response
): Promise<ApiProblemDetails> {
  try {
    const body = (await response.json()) as Partial<ApiProblemDetails>;
    return {
      status: body.status ?? response.status,
      code: body.code ?? `HTTP_${response.status}`,
      title: body.title ?? (response.statusText || "Request Failed"),
      detail: body.detail ?? "An unexpected error occurred while processing the request.",
      errors: Array.isArray(body.errors) ? body.errors : undefined,
    };
  } catch {
    return {
      status: response.status,
      code: `HTTP_${response.status}`,
      title: response.statusText || "Request Failed",
      detail: "Unable to parse server error response. Please try again.",
    };
  }
}
