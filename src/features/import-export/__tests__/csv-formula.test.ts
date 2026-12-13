import Papa from "papaparse";
import { describe, expect, it } from "vitest";
import {
  escapeCsvFormulaCell,
  serializeUniversalCsv,
  unescapeCsvFormulaCell,
  UNIVERSAL_CSV_HEADERS,
} from "@/features/import-export/server/csv-formula";
import type { UniversalExportRow } from "@/features/import-export/contracts";

describe("CSV Formula-Injection Neutralization & Universal Serialization", () => {
  it("neutralizes all dangerous leading spreadsheet formula characters (=, +, -, @, tab, CR)", () => {
    expect(escapeCsvFormulaCell('=HYPERLINK("https://evil.example","Click")')).toBe(
      '\'=HYPERLINK("https://evil.example","Click")'
    );
    expect(escapeCsvFormulaCell("+cmd|' /C calc'!A0")).toBe(
      "'+cmd|' /C calc'!A0"
    );
    expect(escapeCsvFormulaCell("-1+1")).toBe("'-1+1");
    expect(escapeCsvFormulaCell("@SUM(1+1)")).toBe("'@SUM(1+1)");
    expect(escapeCsvFormulaCell("\t=1+1")).toBe("'\t=1+1");
    expect(escapeCsvFormulaCell("\r=1+1")).toBe("'\r=1+1");
    expect(escapeCsvFormulaCell("   =CMD()")).toBe("'   =CMD()");
    expect(escapeCsvFormulaCell("  \t+1")).toBe("'  \t+1");
  });

  it("leaves benign strings and empty values unchanged", () => {
    expect(escapeCsvFormulaCell("XTB Broker")).toBe("XTB Broker");
    expect(escapeCsvFormulaCell("Buy order note 123")).toBe("Buy order note 123");
    expect(escapeCsvFormulaCell("")).toBe("");
    expect(escapeCsvFormulaCell(null)).toBe("");
    expect(escapeCsvFormulaCell(undefined)).toBe("");
  });

  it("reverses formula escaping cleanly for round-trip identity", () => {
    const samples = [
      '=HYPERLINK("http://x.com")',
      "+Broker",
      "-100",
      "@Note",
      "\t=tab",
      "  =spaced",
      "Regular account",
    ];
    for (const sample of samples) {
      expect(unescapeCsvFormulaCell(escapeCsvFormulaCell(sample))).toBe(sample);
    }
    // Preserve legitimate apostrophe strings that do NOT precede a formula trigger
    expect(unescapeCsvFormulaCell("'O'Connor")).toBe("'O'Connor");
  });

  it("escapes untrusted text columns while keeping numeric columns unprefixed in Universal CSV", () => {
    const row: UniversalExportRow = {
      executed_at: "2026-12-01T10:00:00.000Z",
      account_name: "+MaliciousAccount",
      broker_type: "XTB",
      ticker: "=TICK",
      mic: "XETR",
      isin: "IE00BK5BQT80",
      instrument_name: "@Vanguard",
      type: "BUY",
      quantity: "12.34560000",
      unit_price: "100.50000000",
      currency: "EUR",
      fx_rate_to_base: "4.31200000",
      fee: "0.0000",
      split_ratio: "",
      notes: '=HYPERLINK("http://bad.test","Click")',
      import_hash: "a".repeat(64),
    };

    const csv = serializeUniversalCsv([row]);
    const parsed = Papa.parse<Record<string, string>>(csv, {
      header: true,
      skipEmptyLines: true,
    });

    expect(parsed.meta.fields).toEqual([...UNIVERSAL_CSV_HEADERS]);
    expect(parsed.data).toHaveLength(1);
    const out = parsed.data[0]!;
    expect(out.account_name).toBe("'+MaliciousAccount");
    expect(out.ticker).toBe("'=TICK");
    expect(out.instrument_name).toBe("'@Vanguard");
    expect(out.notes).toBe('\'=HYPERLINK("http://bad.test","Click")');
    // Numeric columns stay clean numbers (no leading apostrophe)
    expect(out.quantity).toBe("12.34560000");
    expect(out.unit_price).toBe("100.50000000");
    expect(out.fx_rate_to_base).toBe("4.31200000");
    expect(out.fee).toBe("0.0000");
  });
});
