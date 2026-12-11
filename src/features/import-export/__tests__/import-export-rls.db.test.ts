import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import ExcelJS from "exceljs";
import Papa from "papaparse";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  executeWithAuthContext,
  executeWithSyncContext,
  type QueryClientLike,
  type QueryPoolLike,
} from "@/db/rls";
import { exportTransactionsCsv } from "@/features/import-export/server/export-service";
import {
  commitImport,
  previewImport,
} from "@/features/import-export/server/import-service";
import {
  createAccount,
  createTransaction,
  listTransactions,
} from "@/features/ledger/server/repository";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const ADMIN_ID = "99999999-9999-4999-8999-999999999999";

async function createIsolatedImportDb() {
  const db = new PGlite();
  await db.waitReady;

  const m1 = fs.readFileSync(
    path.resolve(process.cwd(), "drizzle/0001_initial_schema.sql"),
    "utf8"
  );
  const m2 = fs.readFileSync(
    path.resolve(process.cwd(), "drizzle/0002_rls_and_roles.sql"),
    "utf8"
  );
  const m3 = fs.readFileSync(
    path.resolve(process.cwd(), "drizzle/0003_seed_instruments.sql"),
    "utf8"
  );

  await db.exec(m1);
  await db.exec(m2);
  await db.exec(m3);

  const client: QueryClientLike = {
    async query<T = Record<string, unknown>>(text: string, values?: unknown[]) {
      if (text.trim().toUpperCase() === "BEGIN") {
        await db.query("BEGIN");
        await db.query("SET LOCAL ROLE app_runtime");
        return { rows: [] as T[] };
      }
      const res = await db.query<T>(text, values);
      return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
    },
    release() {},
  };

  const runtimePool: QueryPoolLike = { connect: async () => client };
  return { db, runtimePool };
}

async function buildXtbXlsx(rows: unknown[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Cash Operation History");
  for (const r of rows) {
    ws.addRow(r);
  }
  const ab = await wb.xlsx.writeBuffer();
  return Buffer.from(ab);
}

describe("CSV/XLSX Import & Export PostgreSQL RLS Integration (AC-10, AC-11, AC-15, AC-16)", () => {
  let db: PGlite;
  let pool: QueryPoolLike;
  let instrAapl: string;
  let instrVwce: string;
  let instrCdr: string;
  let accAXtb: string;
  let accAMbank: string;
  let accAIke: string;
  let accBXtb: string;

  beforeAll(async () => {
    const setup = await createIsolatedImportDb();
    db = setup.db;
    pool = setup.runtimePool;

    await executeWithAuthContext(pool, async (client) => {
      await client.query(
        `INSERT INTO public.users (id, email, name, role, base_currency) VALUES
          ($1, 'alice@example.com', 'Alice', 'USER', 'PLN'),
          ($2, 'bob@example.com', 'Bob', 'USER', 'PLN'),
          ($3, 'admin@example.com', 'Admin', 'ADMIN', 'PLN')`,
        [USER_A, USER_B, ADMIN_ID]
      );
    });

    const { rows: instrRows } = await db.query<{ id: string; ticker: string }>(
      `SELECT id, ticker FROM public.instruments WHERE ticker IN ('AAPL', 'VWCE.DE', 'CDR.WA')`
    );
    const byTicker = new Map(instrRows.map((r) => [r.ticker, r.id]));
    instrAapl = byTicker.get("AAPL")!;
    instrVwce = byTicker.get("VWCE.DE")!;
    instrCdr = byTicker.get("CDR.WA")!;

    await executeWithSyncContext(pool, async (client) => {
      await client.query(
        `INSERT INTO public.fx_rates (base_currency, quote_currency, rate, rate_date, source, as_of)
         VALUES
           ('USD', 'PLN', '4.10000000', '2026-12-01', 'nbp', '2026-12-01T12:00:00Z'::timestamptz),
           ('EUR', 'PLN', '4.30000000', '2026-12-01', 'nbp', '2026-12-01T12:00:00Z'::timestamptz)`
      );
    });

    accAXtb = (
      await createAccount(
        USER_A,
        { name: "+MaliciousXTB", brokerType: "XTB", currency: "PLN" },
        { pool }
      )
    ).id;
    accAMbank = (
      await createAccount(
        USER_A,
        { name: "mBank", brokerType: "MBANK", currency: "PLN" },
        { pool }
      )
    ).id;
    accAIke = (
      await createAccount(
        USER_A,
        { name: "IKE", brokerType: "IKE", currency: "PLN" },
        { pool }
      )
    ).id;
    accBXtb = (
      await createAccount(
        USER_B,
        { name: "+MaliciousXTB", brokerType: "XTB", currency: "PLN" },
        { pool }
      )
    ).id;
  });

  afterAll(async () => {
    await db.close();
  });

  it("exports formula-safe Universal CSV and achieves 100% re-import idempotency (AC-10)", async () => {
    await createTransaction(
      USER_A,
      {
        accountId: accAXtb,
        instrumentId: instrAapl,
        type: "BUY",
        executedAt: "2026-12-01T10:00:00Z",
        quantity: "0.12345678",
        unitPrice: "100.00",
        currency: "USD",
        fxRateToBase: "4.00",
        fee: "0",
        notes: '=HYPERLINK("https://evil.example","Click")',
      },
      { pool }
    );
    await createTransaction(
      USER_A,
      {
        accountId: accAXtb,
        instrumentId: instrAapl,
        type: "SPLIT",
        executedAt: "2026-12-02T10:00:00Z",
        currency: "USD",
        splitRatio: "4",
        notes: "+cmd|' /C calc'!A0",
      },
      { pool }
    );
    await createTransaction(
      USER_A,
      {
        accountId: accAXtb,
        instrumentId: instrVwce,
        type: "BUY",
        executedAt: "2026-12-03T10:00:00Z",
        quantity: "5",
        unitPrice: "112.40",
        currency: "EUR",
        fxRateToBase: "4.30",
        fee: "1.50",
        notes: "@SUM(1+1)",
      },
      { pool }
    );

    const exported = await exportTransactionsCsv(USER_A, {}, { pool });
    expect(exported.rowCount).toBe(3);

    const parsedExport = Papa.parse<Record<string, string>>(exported.csv, {
      header: true,
      skipEmptyLines: true,
    });
    expect(parsedExport.data).toHaveLength(3);
    expect(parsedExport.data[0]!.account_name).toBe("'+MaliciousXTB");
    expect(parsedExport.data[0]!.notes).toBe(
      '\'=HYPERLINK("https://evil.example","Click")'
    );
    expect(parsedExport.data[1]!.notes).toBe("'+cmd|' /C calc'!A0");
    expect(parsedExport.data[2]!.notes).toBe("'@SUM(1+1)");
    // Clean numeric columns preserved without apostrophe prefix
    expect(parsedExport.data[0]!.quantity).toBe("0.12345678");
    expect(parsedExport.data[2]!.unit_price).toBe("112.40");

    // Immediate dry-run re-import of exact Universal CSV yields 0 new, 3 duplicates, 0 errors
    const preview = await previewImport(
      USER_A,
      {
        kind: "json",
        body: {
          fileName: "portfolio-transactions.csv",
          preset: "universal",
          csvText: exported.csv,
        },
      },
      { pool }
    );
    expect(preview.totalRows).toBe(3);
    expect(preview.newRows).toBe(0);
    expect(preview.duplicateRows).toBe(3);
    expect(preview.errorRows).toBe(0);
    expect(preview.items.every((r) => r.status === "DUPLICATE")).toBe(true);

    const commitRes = await commitImport(
      USER_A,
      {
        kind: "json",
        body: {
          fileName: "portfolio-transactions.csv",
          preset: "universal",
          csvText: exported.csv,
        },
      },
      { pool }
    );
    expect(commitRes).toEqual({
      importedCount: 0,
      skippedDuplicateCount: 3,
      errorCount: 0,
      importedIds: [],
    });

    const txAfter = await listTransactions(USER_A, {}, { pool });
    expect(txAfter.items).toHaveLength(3);

    // Cross-tenant: User B can import that exact same Universal CSV into User B's own '+MaliciousXTB' account!
    const bobPreview = await previewImport(
      USER_B,
      {
        kind: "json",
        body: {
          fileName: "portfolio-transactions.csv",
          preset: "universal",
          csvText: exported.csv,
        },
      },
      { pool }
    );
    expect(bobPreview.newRows).toBe(3);
    expect(bobPreview.duplicateRows).toBe(0);
    const bobCommit = await commitImport(
      USER_B,
      {
        kind: "json",
        body: {
          fileName: "portfolio-transactions.csv",
          preset: "universal",
          csvText: exported.csv,
        },
      },
      { pool }
    );
    expect(bobCommit.importedCount).toBe(3);

    // Admin has zero export visibility into tenant transactions (AC-16)
    const adminExport = await exportTransactionsCsv(ADMIN_ID, {}, { pool });
    expect(adminExport.rowCount).toBe(0);
  });

  it("isolates malformed & duplicate rows in XTB .xlsx & mBank .csv without corrupting DB (AC-11)", async () => {
    const xtbBuffer = await buildXtbXlsx([
      ["XTB Report"],
      ["ID", "Type", "Time", "Symbol", "Volume", "Open Price", "Currency", "FX Rate", "Comment"],
      // Duplicate of existing VWCE.DE BUY 5 @ 112.40 EUR on 2026-12-03T10:00:00Z with fee 0 vs 1.50 -> Wait: let's make an exact match later; first let's test new + invalid
      [1, "Stock purchase", "04/12/2026 09:00:00", "VWCE.DE", 2, 115.5, "EUR", 4.3, "Valid XTB buy"],
      [2, "Stock purchase", "2026-11-31", "CDR.PL", 5, 150, "PLN", 1, "Bad date"],
      [3, "Stock purchase", "05/12/2026 10:00:00", "CDR.PL", -2, 150, "PLN", 1, "Negative qty"],
      [4, "Stock purchase", "06/12/2026 10:00:00", "UNKNOWN.XX", 1, 50, "PLN", 1, "Unknown ticker"],
      [5, "Dividend", "07/12/2026 08:00:00", "AAPL.US", 0, 20, "USD", 4.1, "Dividend"],
    ]);

    const preview = await previewImport(
      USER_A,
      {
        kind: "file",
        buffer: xtbBuffer,
        fileName: "xtb.xlsx",
        preset: "xtb",
        defaultAccountId: accAXtb,
      },
      { pool }
    );

    expect(preview.totalRows).toBe(5);
    expect(preview.newRows).toBe(2);
    expect(preview.errorRows).toBe(3);
    expect(preview.items.find((i) => i.rowNumber === 4)?.status).toBe("ERROR");
    expect(preview.items.find((i) => i.rowNumber === 5)?.status).toBe("ERROR");
    expect(preview.items.find((i) => i.rowNumber === 6)?.status).toBe("ERROR");

    // Preview must NOT have mutated DB
    const beforeCommit = await listTransactions(USER_A, {}, { pool });
    expect(beforeCommit.items).toHaveLength(3);

    // Commit valid rows from preview
    const validCandidates = preview.items
      .filter((i) => i.status === "VALID_NEW" && i.candidate)
      .map((i) => ({ ...i.candidate!, rowNumber: i.rowNumber }));

    const commitRes = await commitImport(
      USER_A,
      {
        kind: "json",
        body: {
          items: validCandidates,
          skippedDuplicateCount: preview.duplicateRows,
          errorCount: preview.errorRows,
        },
      },
      { pool }
    );
    expect(commitRes).toMatchObject({
      importedCount: 2,
      skippedDuplicateCount: 0,
      errorCount: 3,
    });

    // Re-running preview on the same XTB file now marks those 2 rows as DUPLICATE!
    const secondPreview = await previewImport(
      USER_A,
      {
        kind: "file",
        buffer: xtbBuffer,
        fileName: "xtb.xlsx",
        preset: "xtb",
        defaultAccountId: accAXtb,
      },
      { pool }
    );
    expect(secondPreview.newRows).toBe(0);
    expect(secondPreview.duplicateRows).toBe(2);
    expect(secondPreview.errorRows).toBe(3);

    // Test mBank Polish CSV with 1 234,56 normalization
    const mbankCsv = [
      "Data transakcji;Walor;Typ;Liczba;Kurs;Waluta;Prowizja",
      "08.12.2026 11:00:00;CDR.WA;K;3;1 234,56;PLN;12,34",
    ].join("\n");

    const mbankCommit = await commitImport(
      USER_A,
      {
        kind: "json",
        body: {
          fileName: "mbank.csv",
          preset: "mbank",
          defaultAccountId: accAMbank,
          csvText: mbankCsv,
        },
      },
      { pool }
    );
    expect(mbankCommit.importedCount).toBe(1);

    const mbankTxs = await listTransactions(
      USER_A,
      { accountId: accAMbank, instrumentId: instrCdr },
      { pool }
    );
    expect(mbankTxs.items).toHaveLength(1);
    expect(mbankTxs.items[0]!.unitPrice).toBe("1234.56");
    expect(mbankTxs.items[0]!.fee).toBe("12.34");
  });

  it("blocks oversell on direct commit atomically (422 OVERSELL_VIOLATION) and blocks foreign defaultAccountId (404)", async () => {
    // Foreign accountId must reject with 404
    await expect(
      previewImport(
        USER_A,
        {
          kind: "json",
          body: {
            preset: "universal",
            defaultAccountId: accBXtb,
            csvText:
              "executed_at,ticker,type,quantity,unit_price,currency,fx_rate_to_base\n2026-12-01T10:00:00Z,AAPL,BUY,1,100,USD,4.0",
          },
        },
        { pool }
      )
    ).rejects.toMatchObject({ status: 404, code: "ACCOUNT_NOT_FOUND" });

    const beforeCount = (
      await listTransactions(USER_A, { accountId: accAIke }, { pool })
    ).items.length;

    // Direct commit with valid BUY 1 + oversell SELL 5 in accAIke rolls back ENTIRE batch!
    await expect(
      commitImport(
        USER_A,
        {
          kind: "json",
          body: {
            items: [
              {
                accountId: accAIke,
                instrumentId: instrAapl,
                type: "BUY",
                executedAt: "2026-12-01T10:00:00.000Z",
                quantity: "1",
                unitPrice: "100",
                currency: "USD",
                fxRateToBase: "4.0",
                fee: "0",
              },
              {
                accountId: accAIke,
                instrumentId: instrAapl,
                type: "SELL",
                executedAt: "2026-12-02T10:00:00.000Z",
                quantity: "5",
                unitPrice: "110",
                currency: "USD",
                fxRateToBase: "4.1",
                fee: "0",
              },
            ],
          },
        },
        { pool }
      )
    ).rejects.toMatchObject({ status: 422, code: "OVERSELL_VIOLATION" });

    const afterCount = (
      await listTransactions(USER_A, { accountId: accAIke }, { pool })
    ).items.length;
    expect(afterCount).toBe(beforeCount);
  });
});
