import Papa from "papaparse";
import type { UniversalExportRow } from "@/features/import-export/contracts";

const FORMULA_TRIGGER_PATTERN = /^[=+\-@\t\r]/;

export const UNIVERSAL_CSV_HEADERS = [
  "executed_at",
  "account_name",
  "broker_type",
  "ticker",
  "mic",
  "isin",
  "instrument_name",
  "type",
  "quantity",
  "unit_price",
  "currency",
  "fx_rate_to_base",
  "fee",
  "split_ratio",
  "notes",
  "import_hash",
] as const;

/**
 * Neutralizes spreadsheet formula-injection payloads (`=`, `+`, `-`, `@`, `\t`, `\r`)
 * per ADR-0003 by prefixing a leading single quote (`'`) whenever the raw value
 * or its leading-whitespace-trimmed value starts with a dangerous trigger character.
 */
export function escapeCsvFormulaCell(
  value: string | null | undefined
): string {
  if (value === null || value === undefined) return "";
  const str = String(value);
  if (str.length === 0) return "";
  if (
    FORMULA_TRIGGER_PATTERN.test(str) ||
    FORMULA_TRIGGER_PATTERN.test(str.trimStart())
  ) {
    return `'${str}`;
  }
  return str;
}

/**
 * Reverses `escapeCsvFormulaCell` strictly when a leading `'` immediately precedes
 * optional whitespace + a spreadsheet formula trigger character, preserving
 * legitimate leading apostrophes in ordinary text.
 */
export function unescapeCsvFormulaCell(
  value: string | null | undefined
): string {
  if (value === null || value === undefined) return "";
  const str = String(value);
  if (!str.startsWith("'")) return str;
  const rest = str.slice(1);
  if (
    FORMULA_TRIGGER_PATTERN.test(rest) ||
    FORMULA_TRIGGER_PATTERN.test(rest.trimStart())
  ) {
    return rest;
  }
  return str;
}

export function serializeUniversalCsv(
  rows: readonly UniversalExportRow[]
): string {
  const sanitizedRows = rows.map((row) => [
    row.executed_at,
    escapeCsvFormulaCell(row.account_name),
    escapeCsvFormulaCell(row.broker_type),
    escapeCsvFormulaCell(row.ticker),
    escapeCsvFormulaCell(row.mic),
    escapeCsvFormulaCell(row.isin),
    escapeCsvFormulaCell(row.instrument_name),
    row.type,
    row.quantity,
    row.unit_price,
    row.currency,
    row.fx_rate_to_base,
    row.fee,
    row.split_ratio,
    escapeCsvFormulaCell(row.notes),
    row.import_hash,
  ]);

  return Papa.unparse(
    {
      fields: [...UNIVERSAL_CSV_HEADERS],
      data: sanitizedRows,
    },
    {
      newline: "\n",
      quotes: false,
    }
  );
}
