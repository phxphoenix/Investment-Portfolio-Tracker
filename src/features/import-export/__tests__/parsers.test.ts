import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { MAX_IMPORT_FILE_BYTES } from "@/features/import-export/contracts";
import {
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

async function buildXlsxBuffer(
  sheets: Array<{ name: string; rows: unknown[][] }>
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.name);
    for (const r of s.rows) {
      ws.addRow(r);
    }
  }
  const ab = await wb.xlsx.writeBuffer();
  return Buffer.from(ab);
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
});
