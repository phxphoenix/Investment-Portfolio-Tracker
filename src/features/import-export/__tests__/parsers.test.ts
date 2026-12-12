import { describe, expect, it } from "vitest";
import {
  MAX_IMPORT_COLUMNS,
  MAX_IMPORT_FILE_BYTES,
} from "@/features/import-export/contracts";
import {
  buildMinimalXlsxBuffer,
  buildSyntheticZipBuffer,
} from "@/features/import-export/__tests__/xlsx-test-helper";
import {
  parseXlsxBuffer,
  readTabularCsvText,
  readTabularImportFile,
} from "@/features/import-export/server/file-reader";
import {
  normalizeDateInput,
  normalizeDecimalInput,
} from "@/features/import-export/server/number-and-date";
import {
  mapRawRowsToCandidates,
  suggestColumnMapping,
} from "@/features/import-export/server/parsers";
import { extractPrimaryXlsxSheet } from "@/features/import-export/server/xlsx-reader";
import { ApiError } from "@/lib/api-error";

async function buildXlsxBuffer(
  sheets: Array<{ name: string; rows: unknown[][] }>
): Promise<Buffer> {
  return buildMinimalXlsxBuffer(sheets);
}

describe("Number & Date Normalization", () => {
  it("normalizes Polish spaces and comma decimals cleanly", () => {
    expect(normalizeDecimalInput("1 234,56", { locale: "pl" })).toBe("1234.56");
    expect(normalizeDecimalInput("1\u00A0234,5678", { locale: "pl" })).toBe(
      "1234.5678"
    );
    expect(normalizeDecimalInput("0,12345678", { locale: "pl" })).toBe(
      "0.12345678"
    );
    expect(normalizeDecimalInput("1.234,56", { locale: "auto" })).toBe(
      "1234.56"
    );
    expect(normalizeDecimalInput("1,234.56", { locale: "auto" })).toBe(
      "1234.56"
    );
    expect(normalizeDecimalInput("-250,50", { locale: "pl" })).toBe("-250.50");
    expect(normalizeDecimalInput("not-a-number", { locale: "pl" })).toBeNull();
  });

  it("validates ISO, DD.MM.YYYY, and DD/MM/YYYY dates and rejects invalid calendar dates", () => {
    expect(normalizeDateInput("2026-12-08T10:14:22.000Z")).toBe(
      "2026-12-08T10:14:22.000Z"
    );
    expect(normalizeDateInput("08.12.2026 10:14:22")).toBe(
      "2026-12-08T10:14:22.000Z"
    );
    expect(normalizeDateInput("08/12/2026 09:15")).toBe(
      "2026-12-08T09:15:00.000Z"
    );
    expect(normalizeDateInput("2026-11-31")).toBeNull();
    expect(normalizeDateInput("2026-02-30")).toBeNull();
    expect(normalizeDateInput("invalid-date")).toBeNull();
  });
});

describe("File Reader Security Ceilings & Format Parsers (AC-11)", () => {
  it("rejects files exceeding 5 MB ceiling with 413 PAYLOAD_TOO_LARGE", async () => {
    const oversized = Buffer.alloc(MAX_IMPORT_FILE_BYTES + 1, "a");
    await expect(
      readTabularImportFile({
        buffer: oversized,
        fileName: "huge.csv",
        preset: "universal",
      })
    ).rejects.toMatchObject({
      status: 413,
      code: "PAYLOAD_TOO_LARGE",
    });
  });

  it("rejects CSV exceeding 10,000 data rows with 413 ROW_LIMIT_EXCEEDED", () => {
    const header = "executed_at,ticker,type,quantity,unit_price,currency\n";
    const rowLine = "2026-12-01T10:00:00Z,AAPL,BUY,1,100,USD\n";
    const csvText = header + rowLine.repeat(10_001);

    expect(() =>
      readTabularCsvText({ csvText, fileName: "too-many.csv", preset: "universal" })
    ).toThrowError(/10,000/);
  });

  it("rejects spoofed/invalid .xlsx magic bytes", async () => {
    await expect(
      readTabularImportFile({
        buffer: Buffer.from("not an xlsx zip file", "utf8"),
        fileName: "fake.xlsx",
        preset: "xtb",
      })
    ).rejects.toMatchObject({
      status: 400,
      code: "INVALID_FILE_FORMAT",
    });
  });

  it("parses XTB .xlsx Cash Operation History including metadata offset rows & Comment extraction", async () => {
    const xlsxBuf = await buildXlsxBuffer([
      {
        name: "Summary",
        rows: [["Account ID", "123456"]],
      },
      {
        name: "Cash Operation History",
        rows: [
          ["XTB S.A. Cash Operations Report"],
          ["Generated: 2026-12-10"],
          ["ID", "Type", "Time", "Comment", "Symbol", "Amount"],
          [
            1001,
            "Stock purchase",
            "08/12/2026 10:14:22",
            "OPEN BUY 5 @ 112.40",
            "VWCE.DE",
            -562.0,
          ],
          [
            1002,
            "Stock purchase",
            "09/12/2026 11:00:00",
            "OPEN BUY 0.12345678/1.00000000 @ 100.00",
            "AAPL.US",
            -12.35,
          ],
          [
            1003,
            "Withholding tax",
            "10/12/2026 08:00:00",
            "AAPL.US WHT 15%",
            "AAPL.US",
            -3.75,
          ],
          [
            1004,
            "Dividend",
            "10/12/2026 08:00:00",
            "AAPL.US Dividend",
            "AAPL.US",
            25.0,
          ],
          ["Total", "", "", "", "", -553.1],
        ],
      },
    ]);

    const tabular = await readTabularImportFile({
      buffer: xlsxBuf,
      fileName: "xtb_export_2026.xlsx",
      preset: "xtb",
    });

    const mapped = mapRawRowsToCandidates({
      headers: tabular.headers,
      rows: tabular.rows,
      preset: "xtb",
    });

    expect(mapped.candidates).toHaveLength(4);
    expect(mapped.candidates[0]).toMatchObject({
      type: "BUY",
      symbol: "VWCE.DE",
      quantity: "5",
      unitPrice: "112.40",
      executedAt: "2026-12-08T10:14:22.000Z",
    });
    expect(mapped.candidates[1]).toMatchObject({
      type: "BUY",
      symbol: "AAPL.US",
      quantity: "0.12345678",
      unitPrice: "100.00",
    });
    expect(mapped.candidates[2]).toMatchObject({
      type: "WHT",
      symbol: "AAPL.US",
      quantity: "0",
      unitPrice: "3.75",
    });
    expect(mapped.candidates[3]).toMatchObject({
      type: "DIVIDEND",
      symbol: "AAPL.US",
      quantity: "0",
      unitPrice: "25",
    });
  });

  it("parses mBank semicolon-delimited CSV with Polish comma-decimal normalization (1 234,56 -> 1234.56)", () => {
    const mbankCsv = [
      "Historia transakcji eMakler;",
      "Data transakcji;Walor;Typ;Liczba;Kurs;Waluta;Prowizja",
      "02.12.2026 09:30:00;CDR.WA;K;10;1 234,56;PLN;19,50",
      "03.12.2026 14:15:00;PKO.WA;Sprzedaż;4;58,25;PLN;5,00",
      "04.12.2026 00:00:00;PKO.WA;Dywidenda;0;120,40;PLN;0,00",
    ].join("\n");

    const tabular = readTabularCsvText({
      csvText: mbankCsv,
      fileName: "mbank_emakler.csv",
      preset: "mbank",
    });
    const mapped = mapRawRowsToCandidates({
      headers: tabular.headers,
      rows: tabular.rows,
      preset: "mbank",
    });

    expect(mapped.candidates).toHaveLength(3);
    expect(mapped.candidates[0]).toMatchObject({
      type: "BUY",
      symbol: "CDR.WA",
      quantity: "10",
      unitPrice: "1234.56",
      currency: "PLN",
      fee: "19.50",
      executedAt: "2026-12-02T09:30:00.000Z",
    });
    expect(mapped.candidates[1]).toMatchObject({
      type: "SELL",
      symbol: "PKO.WA",
      quantity: "4",
      unitPrice: "58.25",
      fee: "5.00",
    });
    expect(mapped.candidates[2]).toMatchObject({
      type: "DIVIDEND",
      symbol: "PKO.WA",
      quantity: "0",
      unitPrice: "120.40",
    });
  });

  it("supports Custom Interactive Column Mapping on arbitrary CSV headers", () => {
    const customCsv = [
      "Trade Date,Ticker Code,Side,Shares,Fill Price,Curr,FX,Commission,Memo",
      "2026-12-01T10:00:00Z,MSFT,BUY,2.5,410.25,USD,4.05,1.50,Core buy",
    ].join("\n");

    const tabular = readTabularCsvText({
      csvText: customCsv,
      fileName: "custom.csv",
      preset: "custom",
    });
    const suggested = suggestColumnMapping(tabular.headers, "custom");
    expect(suggested.executedAt).toBe("Trade Date");

    const mapped = mapRawRowsToCandidates({
      headers: tabular.headers,
      rows: tabular.rows,
      preset: "custom",
      columnMapping: {
        executedAt: "Trade Date",
        symbol: "Ticker Code",
        type: "Side",
        quantity: "Shares",
        unitPrice: "Fill Price",
        currency: "Curr",
        fxRateToBase: "FX",
        fee: "Commission",
        notes: "Memo",
      },
    });

    expect(mapped.candidates[0]).toMatchObject({
      executedAt: "2026-12-01T10:00:00.000Z",
      symbol: "MSFT",
      type: "BUY",
      quantity: "2.5",
      unitPrice: "410.25",
      currency: "USD",
      fxRateToBase: "4.05",
      fee: "1.50",
      notes: "Core buy",
    });
  });

  it("rejects crafted XLSX zip-bomb Central Directory claiming > 50 MB uncompressed payload", async () => {
    // Construct a minimal synthetic PKZIP buffer with EOCD + Central Directory entry claiming 100 MB uncompressed
    const cdEntry = Buffer.alloc(46 + 8, 0);
    cdEntry.writeUInt32LE(0x02014b50, 0);
    cdEntry.writeUInt32LE(100, 20); // compressed = 100 bytes
    cdEntry.writeUInt32LE(100 * 1024 * 1024, 24); // uncompressed = 100 MB
    cdEntry.writeUInt16LE(8, 28); // filename len
    cdEntry.write("test.xml", 46, "utf8");

    const localHeader = Buffer.alloc(30, 0);
    localHeader.writeUInt32LE(0x04034b50, 0);

    const eocd = Buffer.alloc(22, 0);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(1, 10); // total entries
    eocd.writeUInt32LE(cdEntry.length, 12); // cd size
    eocd.writeUInt32LE(localHeader.length, 16); // cd offset

    const craftedZip = Buffer.concat([localHeader, cdEntry, eocd]);
    await expect(
      readTabularImportFile({
        buffer: craftedZip,
        fileName: "bomb.xlsx",
        preset: "xtb",
      })
    ).rejects.toMatchObject({
      status: 413,
      code: "PAYLOAD_TOO_LARGE",
    });
  });

  it("fails closed on totalEntries = 0 in EOCD (SEC-01 zero-entry bypass)", async () => {
    const sheetXml =
      '<?xml version="1.0"?><worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>ColA</t></is></c><c r="B1" t="inlineStr"><is><t>ColB</t></is></c></row></sheetData></worksheet>';
    const crafted = buildSyntheticZipBuffer(
      [
        {
          fileName: "xl/worksheets/sheet1.xml",
          data: Buffer.from(sheetXml, "utf8"),
        },
      ],
      { totalEntriesOverride: 0 }
    );

    await expect(
      readTabularImportFile({
        buffer: crafted,
        fileName: "zero-entries.xlsx",
        preset: "universal",
      })
    ).rejects.toMatchObject({
      status: 400,
      code: "INVALID_FILE_FORMAT",
    });
  });

  it("fails closed on shifted cdOffset / extraBytes > 0 (SEC-01 cdOffset + cdSize !== eocdOffset)", async () => {
    const sheetXml =
      '<?xml version="1.0"?><worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>ColA</t></is></c><c r="B1" t="inlineStr"><is><t>ColB</t></is></c></row></sheetData></worksheet>';
    const shifted = buildSyntheticZipBuffer(
      [
        {
          fileName: "xl/worksheets/sheet1.xml",
          data: Buffer.from(sheetXml, "utf8"),
        },
      ],
      { cdOffsetShift: -8 }
    );

    await expect(
      readTabularImportFile({
        buffer: shifted,
        fileName: "shifted-cd.xlsx",
        preset: "universal",
      })
    ).rejects.toMatchObject({
      status: 400,
      code: "INVALID_FILE_FORMAT",
    });

    const prepended = buildSyntheticZipBuffer(
      [
        {
          fileName: "xl/worksheets/sheet1.xml",
          data: Buffer.from(sheetXml, "utf8"),
        },
      ],
      {
        prependBytes: Buffer.from("PK\x03\x04EXTRA_PADDING!", "utf8"),
        cdOffsetShift: -18,
      }
    );

    await expect(
      readTabularImportFile({
        buffer: prepended,
        fileName: "prepended-extra.xlsx",
        preset: "universal",
      })
    ).rejects.toMatchObject({
      status: 400,
      code: "INVALID_FILE_FORMAT",
    });
  });

  it("fails closed when Central Directory entry signature is invalid or truncated (never silently breaks)", async () => {
    const sheetXml =
      '<?xml version="1.0"?><worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>A</t></is></c><c r="B1" t="inlineStr"><is><t>B</t></is></c></row></sheetData></worksheet>';
    const zip = buildSyntheticZipBuffer([
      {
        fileName: "xl/worksheets/sheet1.xml",
        data: Buffer.from(sheetXml, "utf8"),
      },
    ]);

    // Corrupt the Central Directory signature 0x02014b50 -> 0x02014b59
    const cdSigIndex = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    expect(cdSigIndex).toBeGreaterThan(0);
    zip[cdSigIndex + 3] = 0x99;

    await expect(
      readTabularImportFile({
        buffer: zip,
        fileName: "bad-cd-sig.xlsx",
        preset: "universal",
      })
    ).rejects.toMatchObject({
      status: 400,
      code: "INVALID_FILE_FORMAT",
    });
  });

  it("aborts streaming inflation without OOM on spoofed uncompressedSize zip bomb (> 25 MB entry)", async () => {
    // Allocate 27 MB of compressible bytes, deflate with zlib, but lie in ZIP header claiming 128 bytes!
    const hugePayload = Buffer.alloc(27 * 1024 * 1024, 0x41);
    const spoofedZip = buildSyntheticZipBuffer([
      {
        fileName: "xl/worksheets/sheet1.xml",
        data: hugePayload,
        method: 8,
        uncompressedSizeOverride: 128,
      },
    ]);

    expect(spoofedZip.byteLength).toBeLessThan(MAX_IMPORT_FILE_BYTES);

    await expect(
      readTabularImportFile({
        buffer: spoofedZip,
        fileName: "spoofed-bomb.xlsx",
        preset: "xtb",
      })
    ).rejects.toMatchObject({
      status: 400,
      code: "FILE_TOO_LARGE",
    });
  });

  it("aborts streaming inflation on cumulative > 50 MB multi-entry spoofed zip bomb", async () => {
    // 3 entries of 19 MB each (each < 25 MB, cumulative 57 MB > 50 MB), headers lie claiming 64 bytes each
    const partPayload = Buffer.alloc(19 * 1024 * 1024, 0x42);
    const multiBomb = buildSyntheticZipBuffer([
      {
        fileName: "xl/worksheets/sheet1.xml",
        data: partPayload,
        method: 8,
        uncompressedSizeOverride: 64,
      },
      {
        fileName: "xl/worksheets/sheet2.xml",
        data: partPayload,
        method: 8,
        uncompressedSizeOverride: 64,
      },
      {
        fileName: "xl/worksheets/sheet3.xml",
        data: partPayload,
        method: 8,
        uncompressedSizeOverride: 64,
      },
    ]);

    expect(multiBomb.byteLength).toBeLessThan(MAX_IMPORT_FILE_BYTES);

    await expect(
      readTabularImportFile({
        buffer: multiBomb,
        fileName: "cumulative-bomb.xlsx",
        preset: "universal",
      })
    ).rejects.toMatchObject({
      status: 400,
      code: "FILE_TOO_LARGE",
    });
  });

  it("rejects unsupported ZIP compression methods", async () => {
    const unsupportedMethodZip = buildSyntheticZipBuffer([
      {
        fileName: "xl/worksheets/sheet1.xml",
        data: Buffer.from("<worksheet/>", "utf8"),
        method: 99,
      },
    ]);

    await expect(
      readTabularImportFile({
        buffer: unsupportedMethodZip,
        fileName: "bad-method.xlsx",
        preset: "universal",
      })
    ).rejects.toMatchObject({
      status: 400,
      code: "INVALID_FILE_FORMAT",
    });
  });

  it("rejects XXE <!DOCTYPE and <!ENTITY payloads in XLSX XML", async () => {
    const xxeWorksheet =
      '<?xml version="1.0" encoding="UTF-8"?>' +
      '<!DOCTYPE worksheet [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>' +
      '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>&xxe;</t></is></c><c r="B1" t="inlineStr"><is><t>Col2</t></is></c></row></sheetData></worksheet>';

    const xxeZip = buildSyntheticZipBuffer([
      {
        fileName: "xl/worksheets/sheet1.xml",
        data: Buffer.from(xxeWorksheet, "utf8"),
      },
    ]);

    await expect(
      readTabularImportFile({
        buffer: xxeZip,
        fileName: "xxe.xlsx",
        preset: "universal",
      })
    ).rejects.toMatchObject({
      status: 400,
      code: "INVALID_FILE_FORMAT",
    });
  });

  it("parses inlineStr, str formula results, XML entities, STORE entries, sparse columns & Excel serial dates", async () => {
    const worksheetXml =
      '<?xml version="1.0" encoding="UTF-8"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      "<sheetData>" +
      '<row r="1">' +
      '<c r="A1" t="inlineStr"><is><t>executed_at</t></is></c>' +
      '<c r="B1" t="s"><v>0</v></c>' +
      '<c r="C1" t="str"><f>"type"</f><v>type</v></c>' +
      '<c r="D1" t="inlineStr"><is><r><t>quan</t></r><r><t>tity</t></r></is></c>' +
      '<c r="E1" t="s"><v>1</v></c>' +
      '<c r="F1" t="inlineStr"><is><t>notes</t></is></c>' +
      "</row>" +
      '<row r="2">' +
      '<c r="A2" s="1"><v>46364.5</v></c>' +
      '<c r="B2" t="inlineStr"><is><t>AT&amp;T &lt;Test&gt; &quot;Corp&quot; &apos;Inc&apos; &#x23;1</t></is></c>' +
      '<c r="C2" t="s"><v>2</v></c>' +
      '<c r="D2"><v>2.5</v></c>' +
      '<c r="E2"><v>100.25</v></c>' +
      '<c r="F2" t="s"><v>3</v></c>' +
      "</row>" +
      "</sheetData>" +
      "</worksheet>";

    const sharedStringsXml =
      '<?xml version="1.0" encoding="UTF-8"?>' +
      '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      "<si><t>ticker</t></si>" +
      "<si><t>unit_price</t></si>" +
      "<si><t>BUY</t></si>" +
      "<si><t>Clean</t><rPh><t>IgnoredRuby</t></rPh></si>" +
      "</sst>";

    const stylesXml =
      '<?xml version="1.0" encoding="UTF-8"?>' +
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      "<cellXfs count=\"2\"><xf numFmtId=\"0\"/><xf numFmtId=\"14\"/></cellXfs>" +
      "</styleSheet>";

    const storedXlsx = buildSyntheticZipBuffer([
      {
        fileName: "xl/sharedStrings.xml",
        data: Buffer.from(sharedStringsXml, "utf8"),
        method: 0,
      },
      {
        fileName: "xl/styles.xml",
        data: Buffer.from(stylesXml, "utf8"),
        method: 0,
      },
      {
        fileName: "xl/worksheets/sheet1.xml",
        data: Buffer.from(worksheetXml, "utf8"),
        method: 0,
      },
    ]);

    const tabular = await parseXlsxBuffer(storedXlsx, "universal");
    expect(tabular.headers).toEqual([
      "executed_at",
      "ticker",
      "type",
      "quantity",
      "unit_price",
      "notes",
    ]);
    expect(tabular.rows).toHaveLength(1);
    expect(tabular.rows[0]?.cells.ticker).toBe('AT&T <Test> "Corp" \'Inc\' #1');
    expect(tabular.rows[0]?.cells.notes).toBe("Clean");
    expect(tabular.rows[0]?.cells.quantity).toBe(2.5);
    expect(tabular.rows[0]?.cells.executed_at).toBeInstanceOf(Date);
    expect((tabular.rows[0]?.cells.executed_at as Date).toISOString()).toBe(
      "2026-12-08T12:00:00.000Z"
    );
  });

  it("rejects .xlsx with non-empty sparse XFD1 cell (col 16383) immediately with 400 COLUMN_LIMIT_EXCEEDED (SEC-07)", async () => {
    const sparseDataXml =
      '<?xml version="1.0" encoding="UTF-8"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      "<sheetData>" +
      '<row r="1">' +
      '<c r="A1" t="inlineStr"><is><t>executed_at</t></is></c>' +
      '<c r="B1" t="inlineStr"><is><t>ticker</t></is></c>' +
      '<c r="XFD1"><v>1</v></c>' +
      "</row>" +
      '<row r="2">' +
      '<c r="A2" t="inlineStr"><is><t>2026-12-08T10:00:00Z</t></is></c>' +
      '<c r="B2" t="inlineStr"><is><t>AAPL</t></is></c>' +
      "</row>" +
      "</sheetData>" +
      "</worksheet>";

    const sparseXlsx = buildSyntheticZipBuffer([
      {
        fileName: "xl/worksheets/sheet1.xml",
        data: Buffer.from(sparseDataXml, "utf8"),
      },
    ]);

    await expect(
      readTabularImportFile({
        buffer: sparseXlsx,
        fileName: "sparse-xfd-oom.xlsx",
        preset: "universal",
      })
    ).rejects.toMatchObject({
      status: 400,
      code: "COLUMN_LIMIT_EXCEEDED",
    });

    // Also reject column index 256 (IW1, 1-based col 257) just above MAX_IMPORT_COLUMNS = 256
    const boundaryExceededXml =
      '<?xml version="1.0" encoding="UTF-8"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      "<sheetData>" +
      '<row r="1">' +
      '<c r="A1" t="inlineStr"><is><t>ticker</t></is></c>' +
      '<c r="IW1" t="inlineStr"><is><t>extra</t></is></c>' +
      "</row>" +
      "</sheetData>" +
      "</worksheet>";

    const boundaryXlsx = buildSyntheticZipBuffer([
      {
        fileName: "xl/worksheets/sheet1.xml",
        data: Buffer.from(boundaryExceededXml, "utf8"),
      },
    ]);

    await expect(
      parseXlsxBuffer(boundaryXlsx, "universal")
    ).rejects.toMatchObject({
      status: 400,
      code: "COLUMN_LIMIT_EXCEEDED",
    });
  });

  it("ignores blank/self-closing formatted XFD1/XFD2 cells in .xlsx without allocating 16,384 columns (SEC-07)", async () => {
    const blankTrailingXfdXml =
      '<?xml version="1.0" encoding="UTF-8"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      "<sheetData>" +
      '<row r="1">' +
      '<c r="A1" t="inlineStr"><is><t>executed_at</t></is></c>' +
      '<c r="B1" t="inlineStr"><is><t>ticker</t></is></c>' +
      '<c r="C1" t="inlineStr"><is><t>type</t></is></c>' +
      '<c r="D1" t="inlineStr"><is><t>quantity</t></is></c>' +
      '<c r="E1" t="inlineStr"><is><t>unit_price</t></is></c>' +
      '<c r="F1" t="inlineStr"><is><t>currency</t></is></c>' +
      '<c r="XFD1"/>' +
      '<c r="XFD1" s="1"><v></v></c>' +
      "</row>" +
      '<row r="2">' +
      '<c r="A2" t="inlineStr"><is><t>2026-12-08T10:00:00Z</t></is></c>' +
      '<c r="B2" t="inlineStr"><is><t>AAPL</t></is></c>' +
      '<c r="C2" t="inlineStr"><is><t>BUY</t></is></c>' +
      '<c r="D2"><v>5</v></c>' +
      '<c r="E2"><v>190.5</v></c>' +
      '<c r="F2" t="inlineStr"><is><t>USD</t></is></c>' +
      '<c r="XFD2"><v></v></c>' +
      '<c r="XFD2" t="b"><v></v></c>' +
      '<c r="XFD2" t="inlineStr"><is><t></t></is></c>' +
      "</row>" +
      "</sheetData>" +
      "</worksheet>";

    const safeXlsx = buildSyntheticZipBuffer([
      {
        fileName: "xl/worksheets/sheet1.xml",
        data: Buffer.from(blankTrailingXfdXml, "utf8"),
      },
    ]);

    const sheet = await extractPrimaryXlsxSheet(safeXlsx, "universal");
    expect(sheet.matrix).toHaveLength(2);
    expect(sheet.matrix[0]).toHaveLength(6);
    expect(sheet.matrix[1]).toHaveLength(6);

    const tabular = await readTabularImportFile({
      buffer: safeXlsx,
      fileName: "excel-blank-xfd.xlsx",
      preset: "universal",
    });

    expect(tabular.headers).toEqual([
      "executed_at",
      "ticker",
      "type",
      "quantity",
      "unit_price",
      "currency",
    ]);
    expect(tabular.headers).toHaveLength(6);
    expect(tabular.rows).toHaveLength(1);
    expect(tabular.rows[0]?.cells.ticker).toBe("AAPL");
    expect(tabular.rows[0]?.cells.quantity).toBe(5);
  });

  it("rejects wide .csv (> 256 columns or > 1024 raw delimiters) immediately with 400 COLUMN_LIMIT_EXCEEDED (SEC-07)", () => {
    const expectColumnLimitExceeded = (fn: () => unknown) => {
      let caught: unknown;
      try {
        fn();
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(ApiError);
      expect(caught).toMatchObject({
        status: 400,
        code: "COLUMN_LIMIT_EXCEEDED",
      });
    };

    const header256 = Array.from(
      { length: MAX_IMPORT_COLUMNS },
      (_, i) => `col_${i}`
    ).join(",");
    const row256 = Array.from(
      { length: MAX_IMPORT_COLUMNS },
      (_, i) => String(i)
    ).join(",");
    const allowed = readTabularCsvText({
      csvText: `${header256}\n${row256}\n`,
      fileName: "exact-256.csv",
      preset: "universal",
    });
    expect(allowed.headers).toHaveLength(MAX_IMPORT_COLUMNS);

    const header300 = Array.from({ length: 300 }, (_, i) => `col_${i}`).join(",");
    const row300 = Array.from({ length: 300 }, (_, i) => String(i)).join(",");
    expectColumnLimitExceeded(() =>
      readTabularCsvText({
        csvText: `${header300}\n${row300}\n`,
        fileName: "wide-300.csv",
        preset: "universal",
      })
    );

    const header5000 = Array.from({ length: 5000 }, (_, i) => `c${i}`).join(",");
    const singleRows = "1\n".repeat(100);
    expectColumnLimitExceeded(() =>
      readTabularCsvText({
        csvText: `${header5000}\n${singleRows}`,
        fileName: "wide-5000.csv",
        preset: "universal",
      })
    );

    // Also reject excessive empty trailing delimiter columns (> 1024) before object allocation
    const wideEmptyTrailing = `ticker,type${",".repeat(1200)}\nAAPL,BUY${",".repeat(1200)}\n`;
    expectColumnLimitExceeded(() =>
      readTabularCsvText({
        csvText: wideEmptyTrailing,
        fileName: "wide-empty-commas.csv",
        preset: "universal",
      })
    );
  });

  it("prevents prototype pollution from crafted __proto__ / constructor / prototype CSV & XLSX headers (SEC-07)", async () => {
    const craftedCsv = [
      "__proto__,constructor,prototype,executed_at,ticker,type,quantity,unit_price,currency",
      '{"polluted":"yes"},evil,evil2,2026-12-08T10:00:00Z,AAPL,BUY,2,150,USD',
    ].join("\n");

    const tabular = readTabularCsvText({
      csvText: craftedCsv,
      fileName: "proto-pollute.csv",
      preset: "universal",
    });

    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.prototype).not.toHaveProperty("polluted");
    expect(tabular.rows).toHaveLength(1);
    const cells = tabular.rows[0]!.cells;
    expect(Object.getPrototypeOf(cells)).toBeNull();
    expect(Object.prototype.hasOwnProperty.call(cells, "__proto__")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(cells, "constructor")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(cells, "prototype")).toBe(false);
    expect(cells.ticker).toBe("AAPL");

    const mapped = mapRawRowsToCandidates({
      headers: tabular.headers,
      rows: tabular.rows,
      preset: "universal",
    });
    expect(mapped.candidates[0]).toMatchObject({
      symbol: "AAPL",
      type: "BUY",
      quantity: "2",
      unitPrice: "150",
    });

    const xlsxWithProto = await buildXlsxBuffer([
      {
        name: "Sheet1",
        rows: [
          ["__proto__", "constructor", "ticker", "type"],
          ['{"polluted":"xlsx"}', "evil", "MSFT", "BUY"],
        ],
      },
    ]);
    const xlsxTabular = await parseXlsxBuffer(xlsxWithProto, "universal");
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.getPrototypeOf(xlsxTabular.rows[0]!.cells)).toBeNull();
    expect(
      Object.prototype.hasOwnProperty.call(xlsxTabular.rows[0]!.cells, "__proto__")
    ).toBe(false);
    expect(xlsxTabular.rows[0]!.cells.ticker).toBe("MSFT");
  });
});
