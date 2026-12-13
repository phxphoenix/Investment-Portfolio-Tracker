import type {
  ColumnMapping,
  ImportPreset,
  ImportRowValidationError,
} from "@/features/import-export/contracts";
import { unescapeCsvFormulaCell } from "@/features/import-export/server/csv-formula";
import type { RawTabularRow } from "@/features/import-export/server/file-reader";
import {
  normalizeDateInput,
  normalizeDecimalInput,
} from "@/features/import-export/server/number-and-date";
import type { MarketMic, TransactionType } from "@/lib/contracts/common";

export interface ParsedRowCandidate {
  rowNumber: number;
  executedAt: string | null;
  symbol: string | null;
  isin: string | null;
  mic: MarketMic | null;
  accountName: string | null;
  type: TransactionType | null;
  quantity: string | null;
  unitPrice: string | null;
  currency: string | null;
  fxRateToBase: string | null;
  fee: string | null;
  splitRatio: string | null;
  notes: string | null;
  errors: ImportRowValidationError[];
}

function buildLookup(cells: Record<string, unknown>): Map<string, unknown> {
  const map = new Map<string, unknown>();
  for (const [k, v] of Object.entries(cells)) {
    map.set(k.trim().toLowerCase(), v);
  }
  return map;
}

function pickFirstValue(
  lookup: Map<string, unknown>,
  candidates: readonly string[]
): unknown {
  for (const key of candidates) {
    const val = lookup.get(key.toLowerCase());
    if (val !== undefined && val !== null && String(val).trim() !== "") {
      return val;
    }
  }
  return undefined;
}

function pickMappedValue(
  cells: Record<string, unknown>,
  lookup: Map<string, unknown>,
  mappedColumn?: string
): unknown {
  if (!mappedColumn) return undefined;
  if (mappedColumn in cells) return cells[mappedColumn];
  return lookup.get(mappedColumn.trim().toLowerCase());
}

function strOrNull(val: unknown): string | null {
  if (val === undefined || val === null) return null;
  const s = unescapeCsvFormulaCell(String(val)).trim();
  return s.length > 0 ? s : null;
}

const VALID_MICS = new Set<MarketMic>([
  "XWAR",
  "XETR",
  "XLON",
  "XNYS",
  "XNAS",
  "CRYPTO",
]);

function normalizeMic(raw: string | null): MarketMic | null {
  if (!raw) return null;
  const upper = raw.trim().toUpperCase() as MarketMic;
  return VALID_MICS.has(upper) ? upper : null;
}

function normalizeGenericType(raw: string | null): TransactionType | null {
  if (!raw) return null;
  const upper = raw.trim().toUpperCase();
  if (
    upper === "BUY" ||
    upper === "SELL" ||
    upper === "DIVIDEND" ||
    upper === "WHT" ||
    upper === "FEE" ||
    upper === "SPLIT"
  ) {
    return upper;
  }
  // Support Polish/broker synonyms in custom mapping too
  if (upper === "K" || upper === "KUPNO" || upper === "NABYCIE") return "BUY";
  if (upper === "S" || upper === "SPRZEDAŻ" || upper === "SPRZEDAZ" || upper === "ZBYCIE") {
    return "SELL";
  }
  if (upper === "DYWIDENDA" || upper === "DIV") return "DIVIDEND";
  if (upper === "PODATEK" || upper === "WITHHOLDING TAX") return "WHT";
  if (upper === "PROWIZJA" || upper === "OPŁATA" || upper === "OPLATA" || upper === "COMMISSION") {
    return "FEE";
  }
  return null;
}

function normalizeXtbType(raw: string | null): TransactionType | null {
  if (!raw) return null;
  const lower = raw.trim().toLowerCase();
  if (
    lower === "buy" ||
    lower.includes("stock purchase") ||
    lower.includes("stocks/etf purchase") ||
    lower.includes("zakup akcji") ||
    lower === "kupno"
  ) {
    return "BUY";
  }
  if (
    lower === "sell" ||
    lower.includes("stock sale") ||
    lower.includes("stocks/etf sale") ||
    lower.includes("sprzedaż akcji") ||
    lower.includes("sprzedaz akcji") ||
    lower === "sprzedaż" ||
    lower === "sprzedaz"
  ) {
    return "SELL";
  }
  if (lower.includes("dividend") || lower.includes("dywidenda")) {
    return "DIVIDEND";
  }
  if (
    lower.includes("withholding") ||
    lower.includes("wht") ||
    lower.includes("podatek")
  ) {
    return "WHT";
  }
  if (
    lower.includes("sec fee") ||
    lower.includes("commission") ||
    lower === "fee" ||
    lower.includes("prowizja") ||
    lower.includes("opłata") ||
    lower.includes("oplata")
  ) {
    return "FEE";
  }
  if (lower.includes("split")) {
    return "SPLIT";
  }
  return null;
}

/**
 * Extracts quantity and unit price from XTB Cash Operation History `Comment` text, e.g.:
 * - "OPEN BUY 5 @ 112.40"
 * - "OPEN BUY 0.12345678/1.00000000 @ 100.00"
 * - "CLOSE BUY 2 @ 130.50"
 */
function parseXtbCommentTrade(comment: string | null): {
  quantity: string | null;
  unitPrice: string | null;
} {
  if (!comment) return { quantity: null, unitPrice: null };
  const match =
    /(?:OPEN|CLOSE)?\s*(?:BUY|SELL)?\s*([\d.,]+)(?:\s*\/\s*[\d.,]+)?\s*@\s*([\d.,]+)/i.exec(
      comment
    );
  if (!match) return { quantity: null, unitPrice: null };
  return {
    quantity: normalizeDecimalInput(match[1], { locale: "auto" }),
    unitPrice: normalizeDecimalInput(match[2], { locale: "auto" }),
  };
}

function stripNegativeSignForCashOutflow(val: string | null): string | null {
  if (!val) return null;
  return val.startsWith("-") ? val.slice(1) : val;
}

export function suggestColumnMapping(
  headers: readonly string[],
  preset: ImportPreset = "custom"
): ColumnMapping {
  const find = (candidates: readonly string[]): string | undefined => {
    for (const c of candidates) {
      const exact = headers.find((h) => h.trim().toLowerCase() === c);
      if (exact) return exact;
    }
    for (const c of candidates) {
      const partial = headers.find((h) =>
        h.trim().toLowerCase().includes(c)
      );
      if (partial) return partial;
    }
    return undefined;
  };

  if (preset === "xtb") {
    return {
      executedAt: find(["time", "open time", "czas", "executed_at", "date"]),
      symbol: find(["symbol", "ticker", "instrument"]),
      isin: find(["isin"]),
      type: find(["type", "typ"]),
      quantity: find(["volume", "quantity", "wolumen", "ilość", "ilosc"]),
      unitPrice: find(["open price", "unit_price", "price", "cena"]),
      amount: find(["amount", "kwota", "wartość"]),
      currency: find(["currency", "waluta"]),
      fxRateToBase: find(["fx_rate_to_base", "fx rate", "kurs"]),
      fee: find(["commission", "fee", "prowizja"]),
      notes: find(["comment", "komentarz", "notes"]),
    };
  }

  if (preset === "mbank") {
    return {
      executedAt: find(["data transakcji", "data zlecenia", "czas", "data", "date"]),
      symbol: find(["walor", "instrument", "papier", "ticker", "symbol"]),
      isin: find(["isin", "kod isin"]),
      type: find(["typ", "rodzaj", "strona", "kierunek", "operacja", "type"]),
      quantity: find(["liczba", "ilość", "ilosc", "wolumen", "quantity"]),
      unitPrice: find(["kurs", "cena", "cena jednostkowa", "price"]),
      amount: find(["wartość", "wartosc", "kwota", "amount"]),
      currency: find(["waluta", "currency"]),
      fxRateToBase: find(["kurs waluty", "kurs fx", "fx rate"]),
      fee: find(["prowizja", "opłata", "oplata", "fee"]),
      notes: find(["uwagi", "komentarz", "notes"]),
    };
  }

  return {
    executedAt: find([
      "executed_at",
      "executedat",
      "trade date",
      "time",
      "date",
      "timestamp",
      "data",
      "czas",
    ]),
    symbol: find(["ticker", "symbol", "ticker code", "walor", "instrument"]),
    isin: find(["isin", "kod isin"]),
    mic: find(["mic", "exchange", "market"]),
    type: find(["type", "side", "action", "typ", "strona", "rodzaj"]),
    quantity: find(["quantity", "qty", "shares", "volume", "liczba", "ilość"]),
    unitPrice: find([
      "unit_price",
      "unitprice",
      "fill price",
      "open price",
      "price",
      "kurs",
      "cena",
    ]),
    amount: find(["amount", "total", "kwota", "wartość"]),
    currency: find(["currency", "curr", "waluta"]),
    fxRateToBase: find([
      "fx_rate_to_base",
      "fxrate",
      "fx",
      "exchange rate",
      "kurs waluty",
    ]),
    fee: find(["fee", "commission", "prowizja"]),
    splitRatio: find(["split_ratio", "splitratio", "split"]),
    accountName: find(["account_name", "account", "broker", "konto"]),
    notes: find(["notes", "memo", "comment", "uwagi", "komentarz"]),
  };
}

function mapUniversalRow(row: RawTabularRow): ParsedRowCandidate {
  const lookup = buildLookup(row.cells);
  const errors: ImportRowValidationError[] = [];

  const rawDate = pickFirstValue(lookup, ["executed_at", "executedat", "date", "time"]);
  const executedAt = normalizeDateInput(rawDate);
  if (!executedAt) {
    errors.push({
      field: "executedAt",
      code: "INVALID_DATE",
      message: "Invalid or missing executed_at ISO timestamp.",
    });
  }

  const rawType = strOrNull(pickFirstValue(lookup, ["type", "side"]));
  const type = normalizeGenericType(rawType);
  if (!type) {
    errors.push({
      field: "type",
      code: "INVALID_TYPE",
      message: `Unsupported transaction type "${rawType ?? ""}".`,
    });
  }

  const symbol = strOrNull(pickFirstValue(lookup, ["ticker", "symbol"]));
  const isin = strOrNull(pickFirstValue(lookup, ["isin"]));
  const rawMic = strOrNull(pickFirstValue(lookup, ["mic"]));
  const mic = normalizeMic(rawMic);
  if (rawMic && !mic) {
    errors.push({
      field: "mic",
      code: "INVALID_MIC",
      message: `Unsupported market MIC "${rawMic}".`,
    });
  }

  if (!symbol && !isin) {
    errors.push({
      field: "symbol",
      code: "MISSING_INSTRUMENT",
      message: "Either ticker/symbol or ISIN must be provided.",
    });
  }

  const rawQty = pickFirstValue(lookup, ["quantity", "qty", "shares"]);
  const quantity =
    rawQty !== undefined ? normalizeDecimalInput(rawQty, { locale: "auto" }) : "0";
  if (rawQty !== undefined && quantity === null) {
    errors.push({
      field: "quantity",
      code: "INVALID_NUMBER",
      message: "Quantity is not a valid decimal number.",
    });
  }

  const rawPrice = pickFirstValue(lookup, ["unit_price", "unitprice", "price"]);
  const unitPrice =
    rawPrice !== undefined
      ? normalizeDecimalInput(rawPrice, { locale: "auto" })
      : "0";
  if (rawPrice !== undefined && unitPrice === null) {
    errors.push({
      field: "unitPrice",
      code: "INVALID_NUMBER",
      message: "Unit price is not a valid decimal number.",
    });
  }

  const rawFee = pickFirstValue(lookup, ["fee", "commission"]);
  const fee =
    rawFee !== undefined ? normalizeDecimalInput(rawFee, { locale: "auto" }) : "0";
  if (rawFee !== undefined && fee === null) {
    errors.push({
      field: "fee",
      code: "INVALID_NUMBER",
      message: "Fee is not a valid decimal number.",
    });
  }

  const rawFx = pickFirstValue(lookup, ["fx_rate_to_base", "fxrate", "fx"]);
  const fxRateToBase =
    rawFx !== undefined ? normalizeDecimalInput(rawFx, { locale: "auto" }) : null;
  if (rawFx !== undefined && fxRateToBase === null) {
    errors.push({
      field: "fxRateToBase",
      code: "INVALID_NUMBER",
      message: "FX rate is not a valid decimal number.",
    });
  }

  const rawSplit = pickFirstValue(lookup, ["split_ratio", "splitratio", "split"]);
  const splitRatio =
    rawSplit !== undefined
      ? normalizeDecimalInput(rawSplit, { locale: "auto" })
      : null;
  if (rawSplit !== undefined && splitRatio === null) {
    errors.push({
      field: "splitRatio",
      code: "INVALID_NUMBER",
      message: "Split ratio is not a valid decimal number.",
    });
  }

  const currencyRaw = strOrNull(pickFirstValue(lookup, ["currency", "curr"]));
  const currency = currencyRaw ? currencyRaw.toUpperCase() : null;
  const accountName = strOrNull(
    pickFirstValue(lookup, ["account_name", "accountname", "account"])
  );
  const notes = strOrNull(pickFirstValue(lookup, ["notes", "comment", "memo"]));

  return {
    rowNumber: row.rowNumber,
    executedAt,
    symbol,
    isin,
    mic,
    accountName,
    type,
    quantity,
    unitPrice,
    currency,
    fxRateToBase,
    fee: fee ?? "0",
    splitRatio,
    notes,
    errors,
  };
}

function mapXtbRow(row: RawTabularRow): ParsedRowCandidate {
  const lookup = buildLookup(row.cells);
  const errors: ImportRowValidationError[] = [];

  const rawDate = pickFirstValue(lookup, [
    "time",
    "open time",
    "czas",
    "czas otwarcia",
    "executed_at",
    "date",
  ]);
  const executedAt = normalizeDateInput(rawDate);
  if (!executedAt) {
    errors.push({
      field: "executedAt",
      code: "INVALID_DATE",
      message: "Invalid or missing XTB transaction timestamp.",
    });
  }

  const rawType = strOrNull(pickFirstValue(lookup, ["type", "typ"]));
  const type = normalizeXtbType(rawType);
  if (!type) {
    errors.push({
      field: "type",
      code: "UNSUPPORTED_XTB_TYPE",
      message: `Unsupported XTB operation type "${rawType ?? ""}".`,
    });
  }

  const symbol = strOrNull(pickFirstValue(lookup, ["symbol", "ticker", "instrument"]));
  const isin = strOrNull(pickFirstValue(lookup, ["isin"]));
  const mic = normalizeMic(strOrNull(pickFirstValue(lookup, ["mic"])));

  if (!symbol && !isin) {
    errors.push({
      field: "symbol",
      code: "MISSING_INSTRUMENT",
      message: "Missing instrument Symbol/ISIN on XTB row.",
    });
  }

  const comment = strOrNull(pickFirstValue(lookup, ["comment", "komentarz", "notes"]));
  const rawQtyCol = pickFirstValue(lookup, ["volume", "quantity", "wolumen", "ilość", "ilosc"]);
  const rawPriceCol = pickFirstValue(lookup, ["open price", "unit_price", "price", "cena", "cena otwarcia"]);
  const rawAmountCol = pickFirstValue(lookup, ["amount", "kwota", "wartość", "wartosc"]);
  const rawFeeCol = pickFirstValue(lookup, ["commission", "fee", "prowizja"]);
  const rawFxCol = pickFirstValue(lookup, ["fx_rate_to_base", "fx rate", "kurs"]);
  const rawSplitCol = pickFirstValue(lookup, ["split_ratio", "split"]);

  let quantity: string | null = null;
  let unitPrice: string | null = null;

  if (type === "BUY" || type === "SELL") {
    const commentParsed = parseXtbCommentTrade(comment);
    if (rawQtyCol !== undefined) {
      quantity = normalizeDecimalInput(rawQtyCol, { locale: "auto" });
      if (quantity === null) {
        errors.push({
          field: "quantity",
          code: "INVALID_NUMBER",
          message: "Invalid XTB volume/quantity value.",
        });
      }
    } else if (commentParsed.quantity !== null) {
      quantity = commentParsed.quantity;
    } else {
      errors.push({
        field: "quantity",
        code: "MISSING_QUANTITY",
        message: "Could not determine quantity from XTB Volume column or Comment.",
      });
    }

    if (rawPriceCol !== undefined) {
      unitPrice = normalizeDecimalInput(rawPriceCol, { locale: "auto" });
      if (unitPrice === null) {
        errors.push({
          field: "unitPrice",
          code: "INVALID_NUMBER",
          message: "Invalid XTB unit price value.",
        });
      }
    } else if (commentParsed.unitPrice !== null) {
      unitPrice = commentParsed.unitPrice;
    } else {
      errors.push({
        field: "unitPrice",
        code: "MISSING_UNIT_PRICE",
        message: "Could not determine unit price from XTB Price column or Comment.",
      });
    }
  } else if (type === "DIVIDEND" || type === "WHT" || type === "FEE") {
    quantity = "0";
    const cashRaw = rawPriceCol ?? rawAmountCol;
    const parsedCash = normalizeDecimalInput(cashRaw, { locale: "auto" });
    if (parsedCash === null) {
      errors.push({
        field: "unitPrice",
        code: "INVALID_AMOUNT",
        message: `Missing or invalid cash amount for XTB ${type} row.`,
      });
    } else if (type === "WHT" || type === "FEE") {
      // XTB Cash Operations record WHT and FEE outflows as negative Amount
      unitPrice = stripNegativeSignForCashOutflow(parsedCash);
    } else {
      unitPrice = parsedCash;
    }
  } else if (type === "SPLIT") {
    quantity = "0";
    unitPrice = "0";
  }

  const fee =
    rawFeeCol !== undefined
      ? stripNegativeSignForCashOutflow(normalizeDecimalInput(rawFeeCol, { locale: "auto" }))
      : "0";
  if (rawFeeCol !== undefined && fee === null) {
    errors.push({
      field: "fee",
      code: "INVALID_NUMBER",
      message: "Invalid fee/commission value.",
    });
  }

  const fxRateToBase =
    rawFxCol !== undefined ? normalizeDecimalInput(rawFxCol, { locale: "auto" }) : null;
  const splitRatio =
    rawSplitCol !== undefined
      ? normalizeDecimalInput(rawSplitCol, { locale: "auto" })
      : null;

  const currencyRaw = strOrNull(pickFirstValue(lookup, ["currency", "waluta"]));
  const currency = currencyRaw ? currencyRaw.toUpperCase() : null;
  const accountName = strOrNull(pickFirstValue(lookup, ["account_name", "account"]));

  return {
    rowNumber: row.rowNumber,
    executedAt,
    symbol,
    isin,
    mic,
    accountName,
    type,
    quantity,
    unitPrice,
    currency,
    fxRateToBase,
    fee: fee ?? "0",
    splitRatio,
    notes: comment,
    errors,
  };
}

function mapMbankRow(row: RawTabularRow): ParsedRowCandidate {
  const lookup = buildLookup(row.cells);
  const errors: ImportRowValidationError[] = [];

  const rawDate = pickFirstValue(lookup, [
    "data transakcji",
    "data zlecenia",
    "czas",
    "data",
    "date",
    "executed_at",
  ]);
  const executedAt = normalizeDateInput(rawDate);
  if (!executedAt) {
    errors.push({
      field: "executedAt",
      code: "INVALID_DATE",
      message: "Invalid or missing mBank transaction date.",
    });
  }

  const rawType = strOrNull(
    pickFirstValue(lookup, ["typ", "rodzaj", "strona", "kierunek", "operacja", "type"])
  );
  const type = normalizeGenericType(rawType);
  if (!type) {
    errors.push({
      field: "type",
      code: "UNSUPPORTED_MBANK_TYPE",
      message: `Unsupported mBank operation type "${rawType ?? ""}".`,
    });
  }

  const symbol = strOrNull(
    pickFirstValue(lookup, ["walor", "instrument", "papier", "ticker", "symbol"])
  );
  const isin = strOrNull(pickFirstValue(lookup, ["isin", "kod isin"]));
  const mic = normalizeMic(strOrNull(pickFirstValue(lookup, ["mic"])));

  if (!symbol && !isin) {
    errors.push({
      field: "symbol",
      code: "MISSING_INSTRUMENT",
      message: "Missing instrument Walor/ISIN on mBank row.",
    });
  }

  const rawQty = pickFirstValue(lookup, ["liczba", "ilość", "ilosc", "wolumen", "quantity"]);
  const rawPrice = pickFirstValue(lookup, ["kurs", "cena", "cena jednostkowa", "price", "unit_price"]);
  const rawAmount = pickFirstValue(lookup, ["wartość", "wartosc", "kwota", "amount"]);
  const rawFee = pickFirstValue(lookup, ["prowizja", "opłata", "oplata", "fee"]);
  const rawFx = pickFirstValue(lookup, ["kurs waluty", "kurs fx", "fx_rate_to_base"]);
  const rawSplit = pickFirstValue(lookup, ["split_ratio", "split"]);

  let quantity =
    rawQty !== undefined ? normalizeDecimalInput(rawQty, { locale: "pl" }) : "0";
  if (rawQty !== undefined && quantity === null) {
    errors.push({
      field: "quantity",
      code: "INVALID_NUMBER",
      message: "Quantity is not a valid Polish/decimal number.",
    });
  }

  let unitPrice =
    rawPrice !== undefined
      ? normalizeDecimalInput(rawPrice, { locale: "pl" })
      : null;

  if (type === "DIVIDEND" || type === "WHT" || type === "FEE") {
    quantity = "0";
    if (unitPrice === null && rawAmount !== undefined) {
      unitPrice = normalizeDecimalInput(rawAmount, { locale: "pl" });
    }
    if (unitPrice === null) {
      errors.push({
        field: "unitPrice",
        code: "INVALID_AMOUNT",
        message: "Missing or invalid Polish cash amount.",
      });
    } else if (type === "WHT" || type === "FEE") {
      unitPrice = stripNegativeSignForCashOutflow(unitPrice);
    }
  } else if (type === "SPLIT") {
    quantity = "0";
    unitPrice = "0";
  } else if (rawPrice !== undefined && unitPrice === null) {
    errors.push({
      field: "unitPrice",
      code: "INVALID_NUMBER",
      message: "Unit price (Kurs) is not a valid decimal number.",
    });
  }

  const fee =
    rawFee !== undefined
      ? stripNegativeSignForCashOutflow(normalizeDecimalInput(rawFee, { locale: "pl" }))
      : "0";
  if (rawFee !== undefined && fee === null) {
    errors.push({
      field: "fee",
      code: "INVALID_NUMBER",
      message: "Commission (Prowizja) is not a valid decimal number.",
    });
  }

  const fxRateToBase =
    rawFx !== undefined ? normalizeDecimalInput(rawFx, { locale: "pl" }) : null;
  if (rawFx !== undefined && fxRateToBase === null) {
    errors.push({
      field: "fxRateToBase",
      code: "INVALID_NUMBER",
      message: "FX rate is not a valid decimal number.",
    });
  }

  const splitRatio =
    rawSplit !== undefined ? normalizeDecimalInput(rawSplit, { locale: "pl" }) : null;

  const currencyRaw = strOrNull(pickFirstValue(lookup, ["waluta", "currency"]));
  const currency = currencyRaw ? currencyRaw.toUpperCase() : null;
  const accountName = strOrNull(pickFirstValue(lookup, ["account_name", "konto", "account"]));
  const notes = strOrNull(pickFirstValue(lookup, ["uwagi", "komentarz", "notes"]));

  return {
    rowNumber: row.rowNumber,
    executedAt,
    symbol,
    isin,
    mic,
    accountName,
    type,
    quantity,
    unitPrice,
    currency,
    fxRateToBase,
    fee: fee ?? "0",
    splitRatio,
    notes,
    errors,
  };
}

function mapCustomRow(
  row: RawTabularRow,
  mapping: ColumnMapping
): ParsedRowCandidate {
  const lookup = buildLookup(row.cells);
  const errors: ImportRowValidationError[] = [];

  const rawDate = pickMappedValue(row.cells, lookup, mapping.executedAt);
  const executedAt = normalizeDateInput(rawDate);
  if (!executedAt) {
    errors.push({
      field: "executedAt",
      code: "INVALID_DATE",
      message: `Invalid or missing timestamp from column "${mapping.executedAt ?? "unmapped"}".`,
    });
  }

  const rawType = strOrNull(pickMappedValue(row.cells, lookup, mapping.type));
  const type = normalizeGenericType(rawType);
  if (!type) {
    errors.push({
      field: "type",
      code: "INVALID_TYPE",
      message: `Unsupported transaction type "${rawType ?? ""}".`,
    });
  }

  const symbol = strOrNull(pickMappedValue(row.cells, lookup, mapping.symbol));
  const isin = strOrNull(pickMappedValue(row.cells, lookup, mapping.isin));
  const rawMic = strOrNull(pickMappedValue(row.cells, lookup, mapping.mic));
  const mic = normalizeMic(rawMic);
  if (!symbol && !isin) {
    errors.push({
      field: "symbol",
      code: "MISSING_INSTRUMENT",
      message: "Mapped symbol or ISIN value is missing.",
    });
  }

  const rawQty = pickMappedValue(row.cells, lookup, mapping.quantity);
  const quantity =
    rawQty !== undefined && String(rawQty).trim() !== ""
      ? normalizeDecimalInput(rawQty, { locale: "auto" })
      : "0";
  if (rawQty !== undefined && String(rawQty).trim() !== "" && quantity === null) {
    errors.push({
      field: "quantity",
      code: "INVALID_NUMBER",
      message: "Mapped quantity is not a valid decimal number.",
    });
  }

  const rawPrice = pickMappedValue(row.cells, lookup, mapping.unitPrice);
  const rawAmount = pickMappedValue(row.cells, lookup, mapping.amount);
  let unitPrice =
    rawPrice !== undefined && String(rawPrice).trim() !== ""
      ? normalizeDecimalInput(rawPrice, { locale: "auto" })
      : rawAmount !== undefined && String(rawAmount).trim() !== ""
        ? normalizeDecimalInput(rawAmount, { locale: "auto" })
        : "0";

  if (
    ((rawPrice !== undefined && String(rawPrice).trim() !== "") ||
      (rawAmount !== undefined && String(rawAmount).trim() !== "")) &&
    unitPrice === null
  ) {
    errors.push({
      field: "unitPrice",
      code: "INVALID_NUMBER",
      message: "Mapped unit price is not a valid decimal number.",
    });
  } else if ((type === "WHT" || type === "FEE") && unitPrice !== null) {
    unitPrice = stripNegativeSignForCashOutflow(unitPrice);
  }

  const rawFee = pickMappedValue(row.cells, lookup, mapping.fee);
  const fee =
    rawFee !== undefined && String(rawFee).trim() !== ""
      ? stripNegativeSignForCashOutflow(normalizeDecimalInput(rawFee, { locale: "auto" }))
      : "0";
  if (rawFee !== undefined && String(rawFee).trim() !== "" && fee === null) {
    errors.push({
      field: "fee",
      code: "INVALID_NUMBER",
      message: "Mapped fee is not a valid decimal number.",
    });
  }

  const rawFx = pickMappedValue(row.cells, lookup, mapping.fxRateToBase);
  const fxRateToBase =
    rawFx !== undefined && String(rawFx).trim() !== ""
      ? normalizeDecimalInput(rawFx, { locale: "auto" })
      : null;
  if (rawFx !== undefined && String(rawFx).trim() !== "" && fxRateToBase === null) {
    errors.push({
      field: "fxRateToBase",
      code: "INVALID_NUMBER",
      message: "Mapped FX rate is not a valid decimal number.",
    });
  }

  const rawSplit = pickMappedValue(row.cells, lookup, mapping.splitRatio);
  const splitRatio =
    rawSplit !== undefined && String(rawSplit).trim() !== ""
      ? normalizeDecimalInput(rawSplit, { locale: "auto" })
      : null;

  const currencyRaw = strOrNull(
    pickMappedValue(row.cells, lookup, mapping.currency)
  );
  const currency = currencyRaw ? currencyRaw.toUpperCase() : null;
  const accountName = strOrNull(
    pickMappedValue(row.cells, lookup, mapping.accountName)
  );
  const notes = strOrNull(pickMappedValue(row.cells, lookup, mapping.notes));

  return {
    rowNumber: row.rowNumber,
    executedAt,
    symbol,
    isin,
    mic,
    accountName,
    type,
    quantity,
    unitPrice,
    currency,
    fxRateToBase,
    fee: fee ?? "0",
    splitRatio,
    notes,
    errors,
  };
}

export function mapRawRowsToCandidates(input: {
  headers: readonly string[];
  rows: readonly RawTabularRow[];
  preset: ImportPreset;
  columnMapping?: ColumnMapping;
}): {
  suggestedMapping: ColumnMapping;
  appliedMapping: ColumnMapping;
  candidates: ParsedRowCandidate[];
} {
  const suggestedMapping = suggestColumnMapping(input.headers, input.preset);
  const hasExplicitMapping =
    input.columnMapping !== undefined &&
    Object.values(input.columnMapping).some(
      (v) => typeof v === "string" && v.trim().length > 0
    );

  const appliedMapping = hasExplicitMapping
    ? input.columnMapping!
    : suggestedMapping;

  const candidates = input.rows.map((row) => {
    if (input.preset === "custom" || hasExplicitMapping) {
      return mapCustomRow(row, appliedMapping);
    }
    if (input.preset === "xtb") {
      return mapXtbRow(row);
    }
    if (input.preset === "mbank") {
      return mapMbankRow(row);
    }
    return mapUniversalRow(row);
  });

  return {
    suggestedMapping,
    appliedMapping,
    candidates,
  };
}
