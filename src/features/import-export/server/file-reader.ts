import ExcelJS from "exceljs";
import Papa from "papaparse";
import {
  type ImportPreset,
  MAX_IMPORT_FILE_BYTES,
  MAX_IMPORT_ROWS,
  MAX_XLSX_UNCOMPRESSED_BYTES,
} from "@/features/import-export/contracts";
import { ApiError } from "@/lib/api-error";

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

function matrixToTabularResult(
  matrix: unknown[][],
  preset: ImportPreset,
  sheetName?: string
): TabularReadResult {
  if (matrix.length === 0) {
    throw new ApiError({
      status: 400,
      code: "EMPTY_IMPORT_FILE",
      title: "Empty Import File",
      detail: "The uploaded file contains no readable rows.",
    });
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

  const headers = makeUniqueHeaders(
    headerRawRow.slice(0, lastNonEmptyHeaderCol + 1)
  );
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

    const cells: Record<string, unknown> = {};
    for (let colIdx = 0; colIdx < headers.length; colIdx += 1) {
      const header = headers[colIdx]!;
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

  return matrixToTabularResult(parsed.data, input.preset);
}

/**
 * Inspects PKZIP Central Directory headers before inflating `.xlsx` entries
 * to prevent zip-bombs (`MAX_XLSX_UNCOMPRESSED_BYTES` = 50 MB, max 500 entries).
 */
function assertSafeXlsxZipArchive(buffer: Buffer): void {
  if (
    buffer.length < 22 ||
    buffer[0] !== 0x50 ||
    buffer[1] !== 0x4b ||
    (buffer[2] !== 0x03 && buffer[2] !== 0x05)
  ) {
    throw new ApiError({
      status: 400,
      code: "INVALID_FILE_FORMAT",
      title: "Invalid XLSX Format",
      detail: "Uploaded .xlsx file does not have a valid ZIP container signature.",
    });
  }

  // Locate End of Central Directory (0x06054b50) scanning backwards
  const searchStart = Math.max(0, buffer.length - 65_557);
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= searchStart; i -= 1) {
    if (
      buffer[i] === 0x50 &&
      buffer[i + 1] === 0x4b &&
      buffer[i + 2] === 0x05 &&
      buffer[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset === -1) {
    throw new ApiError({
      status: 400,
      code: "INVALID_FILE_FORMAT",
      title: "Invalid XLSX Format",
      detail: "Corrupted .xlsx archive (missing ZIP central directory).",
    });
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdSize = buffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);

  if (
    totalEntries === 0xffff ||
    cdOffset === 0xffffffff ||
    cdSize === 0xffffffff ||
    totalEntries > 500
  ) {
    throw new ApiError({
      status: 413,
      code: "PAYLOAD_TOO_LARGE",
      title: "Archive Rejected",
      detail: "XLSX archive exceeds safe entry count or size bounds.",
    });
  }

  let cursor = cdOffset;
  let totalUncompressed = 0;

  for (let idx = 0; idx < totalEntries; idx += 1) {
    if (cursor + 46 > buffer.length) break;
    const sig = buffer.readUInt32LE(cursor);
    if (sig !== 0x02014b50) break;

    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const fileNameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);

    if (
      compressedSize === 0xffffffff ||
      uncompressedSize === 0xffffffff ||
      uncompressedSize > 25 * 1024 * 1024
    ) {
      throw new ApiError({
        status: 413,
        code: "PAYLOAD_TOO_LARGE",
        title: "Zip-Bomb Protection Triggered",
        detail: "XLSX entry uncompressed size exceeds safety ceiling.",
      });
    }

    if (
      uncompressedSize > 1_000_000 &&
      compressedSize > 0 &&
      uncompressedSize / compressedSize > 200
    ) {
      throw new ApiError({
        status: 413,
        code: "PAYLOAD_TOO_LARGE",
        title: "Zip-Bomb Protection Triggered",
        detail: "XLSX archive compression ratio exceeds safety ceiling.",
      });
    }

    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MAX_XLSX_UNCOMPRESSED_BYTES) {
      throw new ApiError({
        status: 413,
        code: "PAYLOAD_TOO_LARGE",
        title: "Zip-Bomb Protection Triggered",
        detail: "XLSX total uncompressed content exceeds the 50 MB safety ceiling.",
      });
    }

    cursor += 46 + fileNameLen + extraLen + commentLen;
  }
}

function extractExcelCellValue(value: ExcelJS.CellValue): unknown {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value;
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return value;
  }
  if (typeof value === "object") {
    if ("richText" in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text ?? "").join("");
    }
    if ("text" in value && typeof value.text === "string") {
      return value.text;
    }
    if ("result" in value) {
      const result = value.result;
      if (
        result !== undefined &&
        result !== null &&
        typeof result === "object" &&
        "error" in result
      ) {
        return "";
      }
      return result ?? "";
    }
  }
  return String(value);
}

function pickWorksheet(
  workbook: ExcelJS.Workbook,
  preset: ImportPreset
): ExcelJS.Worksheet {
  const sheets = workbook.worksheets.filter((ws) => ws.rowCount > 0);
  if (sheets.length === 0) {
    throw new ApiError({
      status: 400,
      code: "EMPTY_IMPORT_FILE",
      title: "Empty XLSX Workbook",
      detail: "The uploaded .xlsx workbook contains no non-empty sheets.",
    });
  }

  if (preset === "xtb") {
    const cashSheet = sheets.find((ws) =>
      /cash\s*operation|operacj/i.test(ws.name)
    );
    if (cashSheet) return cashSheet;

    const posSheet = sheets.find((ws) =>
      /closed\s*position|open\s*position|pozycj|transakcj/i.test(ws.name)
    );
    if (posSheet) return posSheet;
  }

  return sheets[0]!;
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
    (input.buffer[0] === 0x50 && input.buffer[1] === 0x4b && !lowerName.endsWith(".csv"));

  if (isXlsx) {
    assertSafeXlsxZipArchive(input.buffer);

    const workbook = new ExcelJS.Workbook();
    try {
      const arrayBuf = input.buffer.buffer.slice(
        input.buffer.byteOffset,
        input.buffer.byteOffset + input.buffer.byteLength
      );
      await workbook.xlsx.load(
        arrayBuf as unknown as Parameters<typeof workbook.xlsx.load>[0],
        {
          ignoreNodes: [
            "drawing",
            "extLst",
            "sheetCalcPr",
            "conditionalFormatting",
          ],
        }
      );
    } catch {
      throw new ApiError({
        status: 400,
        code: "XLSX_PARSE_ERROR",
        title: "XLSX Parse Error",
        detail: "Unable to read the uploaded .xlsx workbook.",
      });
    }

    const sheet = pickWorksheet(workbook, input.preset);
    if (sheet.actualRowCount > MAX_IMPORT_ROWS + 50) {
      throw new ApiError({
        status: 413,
        code: "ROW_LIMIT_EXCEEDED",
        title: "Row Limit Exceeded",
        detail: `Worksheet "${sheet.name}" exceeds the ${MAX_IMPORT_ROWS.toLocaleString("en-US")} row limit.`,
      });
    }

    const matrix: unknown[][] = [];
    sheet.eachRow({ includeEmpty: false }, (row) => {
      const values = Array.isArray(row.values) ? row.values.slice(1) : [];
      matrix.push(values.map(extractExcelCellValue));
    });

    return matrixToTabularResult(matrix, input.preset, sheet.name);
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
