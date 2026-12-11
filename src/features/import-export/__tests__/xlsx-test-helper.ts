import zlib from "node:zlib";

export interface RawZipEntryInput {
  fileName: string;
  data: Buffer;
  method?: 0 | 8 | number;
  uncompressedSizeOverride?: number;
  compressedSizeOverride?: number;
  flagsOverride?: number;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function indexToExcelColumn(colIndexZeroBased: number): string {
  let n = colIndexZeroBased + 1;
  let col = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    col = String.fromCharCode(65 + rem) + col;
    n = Math.floor((n - 1) / 26);
  }
  return col;
}

/**
 * Builds a standard PKZIP archive in memory using Node's built-in `node:zlib`
 * (`deflateRawSync` + `crc32`). Supports intentional header overrides for
 * adversarial security tests (zip bombs, shifted offsets, invalid counts).
 */
export function buildSyntheticZipBuffer(
  entries: RawZipEntryInput[],
  options?: {
    totalEntriesOverride?: number;
    cdOffsetShift?: number;
    prependBytes?: Buffer;
  }
): Buffer {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = options?.prependBytes ? options.prependBytes.length : 0;

  if (options?.prependBytes) {
    localParts.push(options.prependBytes);
  }

  for (const entry of entries) {
    const method = entry.method ?? 8;
    const rawData = entry.data;
    const compressedData =
      method === 8 ? zlib.deflateRawSync(rawData, { level: 9 }) : rawData;
    const crc = zlib.crc32(rawData) >>> 0;
    const fileNameBuf = Buffer.from(entry.fileName, "utf8");
    const flags = entry.flagsOverride ?? 0;

    const reportedCompressedSize =
      entry.compressedSizeOverride ?? compressedData.length;
    const reportedUncompressedSize =
      entry.uncompressedSizeOverride ?? rawData.length;

    const localHeader = Buffer.alloc(30 + fileNameBuf.length, 0);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(flags, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(reportedCompressedSize >>> 0, 18);
    localHeader.writeUInt32LE(reportedUncompressedSize >>> 0, 22);
    localHeader.writeUInt16LE(fileNameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);
    fileNameBuf.copy(localHeader, 30);

    const cdEntry = Buffer.alloc(46 + fileNameBuf.length, 0);
    cdEntry.writeUInt32LE(0x02014b50, 0);
    cdEntry.writeUInt16LE(20, 4); // version made by
    cdEntry.writeUInt16LE(20, 6); // version needed
    cdEntry.writeUInt16LE(flags, 8);
    cdEntry.writeUInt16LE(method, 10);
    cdEntry.writeUInt32LE(crc, 16);
    cdEntry.writeUInt32LE(reportedCompressedSize >>> 0, 20);
    cdEntry.writeUInt32LE(reportedUncompressedSize >>> 0, 24);
    cdEntry.writeUInt16LE(fileNameBuf.length, 28);
    cdEntry.writeUInt16LE(0, 30);
    cdEntry.writeUInt16LE(0, 32);
    cdEntry.writeUInt32LE(offset >>> 0, 42);
    fileNameBuf.copy(cdEntry, 46);

    localParts.push(localHeader, compressedData);
    cdParts.push(cdEntry);
    offset += localHeader.length + compressedData.length;
  }

  const cdBuffer = Buffer.concat(cdParts);
  const totalEntries = options?.totalEntriesOverride ?? entries.length;
  const cdOffset = offset + (options?.cdOffsetShift ?? 0);

  const eocd = Buffer.alloc(22, 0);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(totalEntries, 8);
  eocd.writeUInt16LE(totalEntries, 10);
  eocd.writeUInt32LE(cdBuffer.length >>> 0, 12);
  eocd.writeUInt32LE(cdOffset >>> 0, 16);

  return Buffer.concat([...localParts, cdBuffer, eocd]);
}

export interface MinimalXlsxSheet {
  name: string;
  rows: unknown[][];
}

/**
 * Generates a valid multi-sheet `.xlsx` OOXML archive in memory using only
 * Node's built-in `node:zlib`, supporting strings (via `xl/sharedStrings.xml`),
 * numbers, booleans, and JS `Date` objects (via Excel serial + `xl/styles.xml`).
 */
export function buildMinimalXlsxBuffer(sheets: MinimalXlsxSheet[]): Buffer {
  const sharedStrings: string[] = [];
  const sharedStringIndex = new Map<string, number>();

  const internString = (text: string): number => {
    const existing = sharedStringIndex.get(text);
    if (existing !== undefined) return existing;
    const idx = sharedStrings.length;
    sharedStrings.push(text);
    sharedStringIndex.set(text, idx);
    return idx;
  };

  const sheetFiles: Array<{
    name: string;
    sheetId: number;
    rId: string;
    target: string;
    xml: string;
  }> = [];

  sheets.forEach((sheet, idx) => {
    const sheetNum = idx + 1;
    const rowsXml: string[] = [];

    sheet.rows.forEach((row, rIdx) => {
      const rowNum = rIdx + 1;
      const cellsXml: string[] = [];

      row.forEach((cellVal, cIdx) => {
        if (cellVal === null || cellVal === undefined || cellVal === "") {
          return;
        }
        const ref = `${indexToExcelColumn(cIdx)}${rowNum}`;
        if (cellVal instanceof Date) {
          const excelSerial =
            (cellVal.getTime() - Date.UTC(1899, 11, 30)) / 86_400_000;
          cellsXml.push(`<c r="${ref}" s="1"><v>${excelSerial}</v></c>`);
        } else if (typeof cellVal === "number" && Number.isFinite(cellVal)) {
          cellsXml.push(`<c r="${ref}"><v>${cellVal}</v></c>`);
        } else if (typeof cellVal === "boolean") {
          cellsXml.push(`<c r="${ref}" t="b"><v>${cellVal ? 1 : 0}</v></c>`);
        } else {
          const sIdx = internString(String(cellVal));
          cellsXml.push(`<c r="${ref}" t="s"><v>${sIdx}</v></c>`);
        }
      });

      rowsXml.push(`<row r="${rowNum}">${cellsXml.join("")}</row>`);
    });

    const worksheetXml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
      `<sheetData>${rowsXml.join("")}</sheetData>` +
      `</worksheet>`;

    sheetFiles.push({
      name: sheet.name,
      sheetId: sheetNum,
      rId: `rId${sheetNum}`,
      target: `worksheets/sheet${sheetNum}.xml`,
      xml: worksheetXml,
    });
  });

  const workbookXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheets>` +
    sheetFiles
      .map(
        (s) =>
          `<sheet name="${escapeXml(s.name)}" sheetId="${s.sheetId}" r:id="${s.rId}"/>`
      )
      .join("") +
    `</sheets></workbook>`;

  const workbookRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    sheetFiles
      .map(
        (s) =>
          `<Relationship Id="${s.rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="${s.target}"/>`
      )
      .join("") +
    `</Relationships>`;

  const sharedStringsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sharedStrings.length}" uniqueCount="${sharedStrings.length}">` +
    sharedStrings
      .map((s) => `<si><t xml:space="preserve">${escapeXml(s)}</t></si>`)
      .join("") +
    `</sst>`;

  const stylesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<cellXfs count="2">` +
    `<xf numFmtId="0"/>` +
    `<xf numFmtId="22" applyNumberFormat="1"/>` +
    `</cellXfs>` +
    `</styleSheet>`;

  const contentTypesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>` +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    sheetFiles
      .map(
        (s) =>
          `<Override PartName="/xl/${s.target}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
      )
      .join("") +
    `</Types>`;

  const rootRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`;

  const entries: RawZipEntryInput[] = [
    { fileName: "[Content_Types].xml", data: Buffer.from(contentTypesXml, "utf8") },
    { fileName: "_rels/.rels", data: Buffer.from(rootRelsXml, "utf8") },
    { fileName: "xl/workbook.xml", data: Buffer.from(workbookXml, "utf8") },
    { fileName: "xl/_rels/workbook.xml.rels", data: Buffer.from(workbookRelsXml, "utf8") },
    { fileName: "xl/sharedStrings.xml", data: Buffer.from(sharedStringsXml, "utf8") },
    { fileName: "xl/styles.xml", data: Buffer.from(stylesXml, "utf8") },
    ...sheetFiles.map((s) => ({
      fileName: `xl/${s.target}`,
      data: Buffer.from(s.xml, "utf8"),
    })),
  ];

  return buildSyntheticZipBuffer(entries);
}
