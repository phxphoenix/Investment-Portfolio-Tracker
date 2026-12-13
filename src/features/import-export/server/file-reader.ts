import Papa from "papaparse";
import {
  type ImportPreset,
  MAX_IMPORT_COLUMNS,
  MAX_IMPORT_FILE_BYTES,
  MAX_IMPORT_ROWS,
} from "@/features/import-export/contracts";
import { extractPrimaryXlsxSheet } from "@/features/import-export/server/xlsx-reader";
import { ApiError } from "@/lib/api-error";

const MAX_RAW_ROW_COLUMNS = 1024;
const RESERVED_PROTOTYPE_KEYS = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

export interface RawTabularRow {
  rowNumber: number;
  cells: Record<string, unknown>;
}

export interface TabularReadResult {
  headers: string[];
  rows: RawTabularRow[];
  sheetName?: string;
}

const KNOWN_HEADER_KEYWORDS = new Set([
  "executed_at",
  "executedat",
  "time",
  "czas",
  "data",
  "data transakcji",
  "data zlecenia",
  "date",
  "open time",
  "close time",
  "trade date",
  "type",
  "typ",
  "rodzaj",
  "strona",
  "kierunek",
  "operacja",
  "side",
  "ticker",
  "symbol",
  "walor",
  "instrument",
  "papier",
  "isin",
  "kod isin",
  "mic",
  "comment",
  "komentarz",
  "amount",
  "kwota",
  "wartość",
  "wartosc",
  "quantity",
  "volume",
  "wolumen",
  "liczba",
  "ilość",
  "ilosc",
  "shares",
  "unit_price",
  "unitprice",
  "price",
  "open price",
  "kurs",
  "cena",
  "currency",
  "waluta",
  "fee",
  "commission",
  "prowizja",
  "opłata",
  "oplata",
  "fx_rate_to_base",
  "fxrate",
  "fx",
  "account_name",
  "accountname",
  "split_ratio",
  "notes",
]);

function normalizeCellForHeader(val: unknown): string {
  if (val === null || val === undefined) return "";
  return String(val).replace(/\s+/g, " ").trim();
}

function isSummaryOrEmptyRow(cells: unknown[]): boolean {
  const nonEmpty = cells
    .map((c) => (c === null || c === undefined ? "" : String(c).trim()))
    .filter((s) => s.length > 0);
  if (nonEmpty.length === 0) return true;

  const first = nonEmpty[0]?.toLowerCase() ?? "";
  if (
    nonEmpty.length <= 2 &&
    (first === "total" ||
      first === "suma" ||
      first === "razem" ||
      first === "podsumowanie")
  ) {
    return true;
  }
  return false;
}

function detectHeaderRowIndex(
  matrix: unknown[][],
  preset: ImportPreset
): number {
  const scanLimit = Math.min(matrix.length, 35);
  let bestIndex = 0;
  let bestScore = -1;

  for (let i = 0; i < scanLimit; i += 1) {
    const row = matrix[i] ?? [];
    const normalized = row.map(normalizeCellForHeader);
    const nonEmpty = normalized.filter((c) => c.length > 0);
    if (nonEmpty.length < 2) continue;

    let keywordMatches = 0;
    for (const cell of nonEmpty) {
      if (KNOWN_HEADER_KEYWORDS.has(cell.toLowerCase())) {
        keywordMatches += 1;
      }
    }

    // In custom/universal CSVs, row 0 with >= 2 headers and no metadata preface wins immediately if it has matches or if no later row beats it strongly
    const score = keywordMatches * 10 + nonEmpty.length;
    if (score > bestScore) {
      bestScore = score;
      bestIndex = i;
    }

    if (
      (preset === "universal" || preset === "custom") &&
      i === 0 &&
      nonEmpty.length >= 3
    ) {
      if (keywordMatches >= 2 || preset === "custom") {
        return 0;
      }
    }
  }

  return bestIndex;
}

function makeUniqueHeaders(rawHeaders: unknown[]): string[] {
  const seen = new Map<string, number>();
  return rawHeaders.map((raw, idx) => {
    const base = normalizeCellForHeader(raw) || `Column_${idx + 1}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
}

function assertMatrixColumnLimits(matrix: unknown[][]): void {
  for (let rowIdx = 0; rowIdx < matrix.length; rowIdx += 1) {
    const row = matrix[rowIdx];
    if (!row) continue;

    if (row.length > MAX_RAW_ROW_COLUMNS) {
      throw new ApiError({
        status: 400,
        code: "COLUMN_LIMIT_EXCEEDED",
        title: "Too Many Columns",
        detail: `Uploaded file row ${rowIdx + 1} has ${row.length} columns, exceeding the maximum width of ${MAX_RAW_ROW_COLUMNS} columns.`,
      });
    }

    let nonEmptyCols = 0;
    for (let colIdx = 0; colIdx < row.length; colIdx += 1) {
      const cell = row[colIdx];
      if (
        cell !== null &&
        cell !== undefined &&
        String(cell).trim().length > 0
      ) {
        nonEmptyCols += 1;
        if (nonEmptyCols > MAX_IMPORT_COLUMNS) {
          throw new ApiError({
            status: 400,
            code: "COLUMN_LIMIT_EXCEEDED",
            title: "Too Many Columns",
            detail: `Uploaded file row ${rowIdx + 1} exceeds the maximum limit of ${MAX_IMPORT_COLUMNS} columns.`,
          });
        }
      }
    }
  }
}

function matrixToTabularResult(
  matrix: unknown[][],
  preset: ImportPreset,
  sheetName?: string,
  options?: { columnLimitsChecked?: boolean }
): TabularReadResult {
  if (matrix.length === 0) {
    throw new ApiError({
      status: 400,
      code: "EMPTY_IMPORT_FILE",
      title: "Empty Import File",
      detail: "The uploaded file contains no readable rows.",
    });
  }

  if (!options?.columnLimitsChecked) {
    assertMatrixColumnLimits(matrix);
  }

  const headerIdx = detectHeaderRowIndex(matrix, preset);
  const headerRawRow = matrix[headerIdx] ?? [];

  // Trim trailing empty header columns
  let lastNonEmptyHeaderCol = headerRawRow.length - 1;
  while (
    lastNonEmptyHeaderCol >= 0 &&
    normalizeCellForHeader(headerRawRow[lastNonEmptyHeaderCol]) === ""
  ) {
    lastNonEmptyHeaderCol -= 1;
  }

  if (lastNonEmptyHeaderCol < 0) {
    throw new ApiError({
      status: 400,
      code: "MISSING_HEADERS",
      title: "Missing Column Headers",
      detail: "Could not locate a valid column header row in the uploaded file.",
    });
  }

  if (lastNonEmptyHeaderCol + 1 > MAX_IMPORT_COLUMNS) {
    throw new ApiError({
      status: 400,
      code: "COLUMN_LIMIT_EXCEEDED",
      title: "Too Many Columns",
      detail: `Header row spans ${lastNonEmptyHeaderCol + 1} columns, exceeding the maximum limit of ${MAX_IMPORT_COLUMNS} columns.`,
    });
  }

  const headers = makeUniqueHeaders(
    headerRawRow.slice(0, lastNonEmptyHeaderCol + 1)
  );
  if (headers.length > MAX_IMPORT_COLUMNS) {
    throw new ApiError({
      status: 400,
      code: "COLUMN_LIMIT_EXCEEDED",
      title: "Too Many Columns",
      detail: `Header row exceeds the maximum limit of ${MAX_IMPORT_COLUMNS} columns.`,
    });
  }

  const rows: RawTabularRow[] = [];

  for (let i = headerIdx + 1; i < matrix.length; i += 1) {
    const rawRow = matrix[i] ?? [];
    if (isSummaryOrEmptyRow(rawRow)) continue;

    if (rows.length >= MAX_IMPORT_ROWS) {
      throw new ApiError({
        status: 413,
        code: "ROW_LIMIT_EXCEEDED",
        title: "Row Limit Exceeded",
        detail: `Uploaded file exceeds the maximum limit of ${MAX_IMPORT_ROWS.toLocaleString("en-US")} rows.`,
      });
    }

    const cells = Object.create(null) as Record<string, unknown>;
    for (let colIdx = 0; colIdx < headers.length; colIdx += 1) {
      const header = headers[colIdx]!;
      if (RESERVED_PROTOTYPE_KEYS.has(header)) {
        continue;
      }
      cells[header] = colIdx < rawRow.length ? rawRow[colIdx] : "";
    }

    rows.push({
      rowNumber: i + 1, // 1-based line/spreadsheet row number for clear user error reporting
      cells,
    });
  }

  return {
    headers,
    rows,
    ...(sheetName ? { sheetName } : {}),
  };
}

function detectCsvDelimiter(csvText: string, preset: ImportPreset): string {
  const sampleLines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .slice(0, 15);

  const countOutsideQuotes = (line: string, delim: string): number => {
    let inQuotes = false;
    let count = 0;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (!inQuotes && ch === delim) {
        count += 1;
      }
    }
    return count;
  };

  let semiMax = 0;
  let commaMax = 0;
  let tabMax = 0;
  for (const line of sampleLines) {
    semiMax = Math.max(semiMax, countOutsideQuotes(line, ";"));
    commaMax = Math.max(commaMax, countOutsideQuotes(line, ","));
    tabMax = Math.max(tabMax, countOutsideQuotes(line, "\t"));
  }

  if (preset === "mbank" && semiMax >= 2) return ";";
  if (semiMax >= 2 && semiMax >= commaMax && semiMax >= tabMax) return ";";
  if (tabMax >= 2 && tabMax > commaMax) return "\t";
  return ",";
}

export function readTabularCsvText(input: {
  csvText: string;
  fileName?: string;
  preset: ImportPreset;
}): TabularReadResult {
  const byteSize = Buffer.byteLength(input.csvText, "utf8");
  if (byteSize > MAX_IMPORT_FILE_BYTES) {
    throw new ApiError({
      status: 413,
      code: "PAYLOAD_TOO_LARGE",
      title: "Payload Too Large",
      detail: "Uploaded CSV exceeds the 5 MB safety limit.",
    });
  }

  if (input.csvText.includes("\0")) {
    throw new ApiError({
      status: 400,
      code: "INVALID_FILE_FORMAT",
      title: "Invalid CSV Format",
      detail: "Uploaded file contains binary NUL bytes and is not a valid UTF-8 CSV.",
    });
  }

  const stripped = input.csvText.replace(/^\uFEFF/, "");
  if (!stripped.trim()) {
    throw new ApiError({
      status: 400,
      code: "EMPTY_IMPORT_FILE",
      title: "Empty Import File",
      detail: "Uploaded CSV file is empty.",
    });
  }

  const delimiter = detectCsvDelimiter(stripped, input.preset);
  const parsed = Papa.parse<string[]>(stripped, {
    delimiter,
    header: false,
    skipEmptyLines: false,
  });

  if (parsed.errors.length > 0 && parsed.data.length === 0) {
    throw new ApiError({
      status: 400,
      code: "CSV_PARSE_ERROR",
      title: "CSV Parse Error",
      detail: parsed.errors[0]?.message ?? "Unable to parse CSV content.",
    });
  }

  assertMatrixColumnLimits(parsed.data);

  // Fast pre-check before building cell records (allow up to 50 header/metadata rows)
  if (parsed.data.length > MAX_IMPORT_ROWS + 50) {
    const nonEmptyCount = parsed.data.filter((r) =>
      r.some((cell) => String(cell ?? "").trim().length > 0)
    ).length;
    if (nonEmptyCount > MAX_IMPORT_ROWS + 50) {
      throw new ApiError({
        status: 413,
        code: "ROW_LIMIT_EXCEEDED",
        title: "Row Limit Exceeded",
        detail: `Uploaded CSV exceeds the maximum limit of ${MAX_IMPORT_ROWS.toLocaleString("en-US")} rows.`,
      });
    }
  }

  return matrixToTabularResult(parsed.data, input.preset, undefined, {
    columnLimitsChecked: true,
  });
}

export async function parseXlsxBuffer(
  buffer: Buffer,
  preset: ImportPreset = "universal"
): Promise<TabularReadResult> {
  const { sheetName, matrix } = await extractPrimaryXlsxSheet(buffer, preset);
  return matrixToTabularResult(matrix, preset, sheetName);
}

export async function readTabularImportFile(input: {
  buffer: Buffer;
  fileName: string;
  preset: ImportPreset;
}): Promise<TabularReadResult> {
  if (input.buffer.byteLength > MAX_IMPORT_FILE_BYTES) {
    throw new ApiError({
      status: 413,
      code: "PAYLOAD_TOO_LARGE",
      title: "Payload Too Large",
      detail: "Uploaded file exceeds the 5 MB safety limit.",
    });
  }

  if (input.buffer.byteLength === 0) {
    throw new ApiError({
      status: 400,
      code: "EMPTY_IMPORT_FILE",
      title: "Empty Import File",
      detail: "Uploaded file is empty.",
    });
  }

  const lowerName = input.fileName.trim().toLowerCase();
  const isXlsx =
    lowerName.endsWith(".xlsx") ||
    (input.buffer[0] === 0x50 &&
      input.buffer[1] === 0x4b &&
      !lowerName.endsWith(".csv"));

  if (isXlsx) {
    return parseXlsxBuffer(input.buffer, input.preset);
  }

  if (!lowerName.endsWith(".csv") && !lowerName.endsWith(".txt")) {
    throw new ApiError({
      status: 400,
      code: "UNSUPPORTED_FILE_TYPE",
      title: "Unsupported File Type",
      detail: "Only .csv and .xlsx files are supported for import.",
    });
  }

  return readTabularCsvText({
    csvText: input.buffer.toString("utf8"),
    fileName: input.fileName,
    preset: input.preset,
  });
}
