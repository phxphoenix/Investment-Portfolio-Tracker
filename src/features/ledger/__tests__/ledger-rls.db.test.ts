import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  executeWithAuthContext,
  executeWithSyncContext,
  executeWithTenantContext,
  type QueryClientLike,
  type QueryPoolLike,
} from "@/db/rls";
import { toDecimal } from "@/features/ledger/server/decimal-math";
import {
  createAccount,
  createTransaction,
  deleteAccount,
  deleteTransaction,
  getHoldings,
  getTransactionById,
  listAccounts,
  listTransactions,
  updateAccount,
  updateTransaction,
} from "@/features/ledger/server/repository";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const ADMIN_ID = "99999999-9999-4999-8999-999999999999";

async function createIsolatedLedgerDb() {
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

describe("Ledger Repository & PostgreSQL RLS integration (AC-01..07, AC-15, AC-16)", () => {
  let db: PGlite;
  let pool: QueryPoolLike;
  let instrAapl: string;
  let instrVwce: string;
  let instrBtc: string;
  let accountAXtb: string;
  let accountAIke: string;
  let accountBIke: string;

  beforeAll(async () => {
    const setup = await createIsolatedLedgerDb();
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
      `SELECT id, ticker FROM public.instruments WHERE ticker IN ('AAPL', 'VWCE.DE', 'BTC-USD')`
    );
    const byTicker = new Map(instrRows.map((r) => [r.ticker, r.id]));
    instrAapl = byTicker.get("AAPL")!;
    instrVwce = byTicker.get("VWCE.DE")!;
    instrBtc = byTicker.get("BTC-USD")!;

    // Seed quotes & FX rates under market_sync scope
    const nowIso = "2026-12-11T12:00:00Z";
    await executeWithSyncContext(pool, async (client) => {
      await client.query(
        `INSERT INTO public.market_quotes (instrument_id, price, currency, previous_close, change_pct, as_of, source)
         VALUES
           ($1, '110.00000000', 'USD', '105.00000000', '4.7619', $4::timestamptz, 'yahoo'),
           ($2, '125.00000000', 'EUR', '124.00000000', '0.8065', $4::timestamptz, 'yahoo'),
           ($3, '100000.00000000', 'USD', '99000.00000000', '1.0101', '2026-12-11T11:00:00Z'::timestamptz, 'coingecko')`,
        [instrAapl, instrVwce, instrBtc, nowIso]
      );
      await client.query(
        `INSERT INTO public.fx_rates (base_currency, quote_currency, rate, rate_date, source, as_of)
         VALUES
           ('USD', 'PLN', '4.50000000', '2026-12-11', 'nbp', $1::timestamptz),
           ('EUR', 'PLN', '4.30000000', '2026-12-11', 'nbp', $1::timestamptz)`,
        [nowIso]
      );
    });

    const accAXtb = await createAccount(
      USER_A,
      { name: "XTB", brokerType: "XTB", currency: "PLN" },
      { pool }
    );
    const accAIke = await createAccount(
      USER_A,
      { name: "IKE", brokerType: "IKE", currency: "PLN" },
      { pool }
    );
    const accBIke = await createAccount(
      USER_B,
      { name: "Bob IKE", brokerType: "IKE", currency: "PLN" },
      { pool }
    );
    accountAXtb = accAXtb.id;
    accountAIke = accAIke.id;
    accountBIke = accBIke.id;
  });

  afterAll(async () => {
    await db.close();
  });

  it("enforces account CRUD, uniqueness (409), and cross-tenant 404 isolation", async () => {
    const temp = await createAccount(
      USER_A,
      { name: "Temp Account", brokerType: "OTHER", currency: "EUR" },
      { pool }
    );
    const updated = await updateAccount(
      USER_A,
      temp.id,
      { name: "Renamed Account" },
      { pool }
    );
    expect(updated.name).toBe("Renamed Account");

    // Duplicate account name rejected with 409
    await expect(
      createAccount(
        USER_A,
        { name: "XTB", brokerType: "XTB", currency: "PLN" },
        { pool }
      )
    ).rejects.toMatchObject({ status: 409, code: "ACCOUNT_NAME_CONFLICT" });

    // Cross-tenant PATCH / DELETE on User B's account returns 404
    await expect(
      updateAccount(USER_A, accountBIke, { name: "Hijacked" }, { pool })
    ).rejects.toMatchObject({ status: 404, code: "ACCOUNT_NOT_FOUND" });
    await expect(
      deleteAccount(USER_A, accountBIke, { pool })
    ).rejects.toMatchObject({ status: 404, code: "ACCOUNT_NOT_FOUND" });

    const del = await deleteAccount(USER_A, temp.id, { pool });
    expect(del.deleted).toBe(true);
  });

  it("enforces chronological oversell protection across POST, PATCH, and DELETE without corrupting DB (AC-02, AC-03)", async () => {
    const buyTx = await createTransaction(
      USER_A,
      {
        accountId: accountAXtb,
        instrumentId: instrVwce,
        type: "BUY",
        executedAt: "2026-11-01T10:00:00Z",
        quantity: "2",
        unitPrice: "100",
        currency: "EUR",
        fxRateToBase: "4.20",
        fee: "0",
      },
      { pool }
    );

    const splitTx = await createTransaction(
      USER_A,
      {
        accountId: accountAXtb,
        instrumentId: instrVwce,
        type: "SPLIT",
        executedAt: "2026-11-05T10:00:00Z",
        currency: "EUR",
        splitRatio: "4",
      },
      { pool }
    );

    const sellTx = await createTransaction(
      USER_A,
      {
        accountId: accountAXtb,
        instrumentId: instrVwce,
        type: "SELL",
        executedAt: "2026-11-10T10:00:00Z",
        quantity: "3",
        unitPrice: "30",
        currency: "EUR",
        fxRateToBase: "4.25",
        fee: "0",
      },
      { pool }
    );

    // 1. POST oversell (8 - 3 = 5 remaining, trying to sell 6) -> 422
    await expect(
      createTransaction(
        USER_A,
        {
          accountId: accountAXtb,
          instrumentId: instrVwce,
          type: "SELL",
          executedAt: "2026-11-12T10:00:00Z",
          quantity: "6",
          unitPrice: "30",
          currency: "EUR",
          fxRateToBase: "4.25",
        },
        { pool }
      )
    ).rejects.toMatchObject({ status: 422, code: "OVERSELL_VIOLATION" });

    // 2. PATCH reducing initial BUY below subsequent SELL (0.5 * 4 = 2 < 3 sold) -> 422
    await expect(
      updateTransaction(USER_A, buyTx.id, { quantity: "0.5" }, { pool })
    ).rejects.toMatchObject({ status: 422, code: "OVERSELL_VIOLATION" });

    // 3. DELETE initial BUY when subsequent SPLIT / SELL exist -> 422
    await expect(
      deleteTransaction(USER_A, buyTx.id, { pool })
    ).rejects.toMatchObject({ status: 422, code: "SPLIT_WITHOUT_OPEN_POSITION" });

    // 4. DELETE SPLIT causing subsequent SELL 3 to exceed original BUY 2 -> 422
    await expect(
      deleteTransaction(USER_A, splitTx.id, { pool })
    ).rejects.toMatchObject({ status: 422, code: "OVERSELL_VIOLATION" });

    // 5. Account with transactions cannot be deleted -> 409
    await expect(
      deleteAccount(USER_A, accountAXtb, { pool })
    ).rejects.toMatchObject({ status: 409, code: "ACCOUNT_HAS_TRANSACTIONS" });

    // Verify original transactions remained intact after all rejected mutations
    const txList = await listTransactions(
      USER_A,
      { accountId: accountAXtb, instrumentId: instrVwce },
      { pool }
    );
    expect(txList.items).toHaveLength(3);
    expect(sellTx.id).toBeTruthy();
  });

  it("computes exact Price vs FX P&L, fractional BTC precision, and cursor pagination (AC-01, AC-05, AC-13)", async () => {
    // AAPL: Buy 1 @ 100 USD, FX 4.00 -> quote 110 USD, FX 4.50 -> +40 Price, +55 FX, +95 Total
    await createTransaction(
      USER_A,
      {
        accountId: accountAIke,
        instrumentId: instrAapl,
        type: "BUY",
        executedAt: "2026-12-01T10:00:00Z",
        quantity: "1",
        unitPrice: "100.00",
        currency: "USD",
        fxRateToBase: "4.00",
        fee: "0",
      },
      { pool }
    );

    // BTC: Fractional satoshi buys (AC-01)
    await createTransaction(
      USER_A,
      {
        accountId: accountAXtb,
        instrumentId: instrBtc,
        type: "BUY",
        executedAt: "2026-12-02T10:00:00Z",
        quantity: "0.12345678",
        unitPrice: "50000",
        currency: "USD",
        fxRateToBase: "4.00",
      },
      { pool }
    );
    await createTransaction(
      USER_A,
      {
        accountId: accountAXtb,
        instrumentId: instrBtc,
        type: "BUY",
        executedAt: "2026-12-03T10:00:00Z",
        quantity: "0.87654322",
        unitPrice: "60000",
        currency: "USD",
        fxRateToBase: "4.20",
      },
      { pool }
    );

    const holdings = await getHoldings(
      USER_A,
      { accountId: "all", status: "open" },
      { pool, now: new Date("2026-12-11T12:00:00Z") }
    );

    const aapl = holdings.items.find((i) => i.instrumentId === instrAapl)!;
    expect(aapl.unrealizedPriceReturnBase).toBe("40.0000");
    expect(aapl.unrealizedFxImpactBase).toBe("55.0000");
    expect(aapl.unrealizedTotalPnlBase).toBe("95.0000");

    const btc = holdings.items.find((i) => i.instrumentId === instrBtc)!;
    expect(btc.quantity).toBe("1.00000000");
    expect(btc.isStale).toBe(true); // 60m old > 30m crypto threshold

    // Cursor pagination check (limit=2 across User A's transactions)
    const page1 = await listTransactions(USER_A, { limit: 2 }, { pool });
    expect(page1.items).toHaveLength(2);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextCursor).toBeTruthy();

    const page2 = await listTransactions(
      USER_A,
      { limit: 2, cursor: page1.nextCursor! },
      { pool }
    );
    expect(page2.items.length).toBeGreaterThan(0);
    const page1Ids = new Set(page1.items.map((t) => t.id));
    for (const item of page2.items) {
      expect(page1Ids.has(item.id)).toBe(false);
    }
  });

  it("isolates tenant transactions, user overrides, tags, and admin access completely (AC-07, AC-15, AC-16)", async () => {
    const bobTx = await createTransaction(
      USER_B,
      {
        accountId: accountBIke,
        instrumentId: instrAapl,
        type: "BUY",
        executedAt: "2026-12-01T10:00:00Z",
        quantity: "5",
        unitPrice: "100",
        currency: "USD",
        fxRateToBase: "4.00",
      },
      { pool }
    );

    // User A creates override & tag on AAPL; Bob does NOT see them
    await executeWithTenantContext(pool, USER_A, async (client) => {
      await client.query(
        `INSERT INTO public.user_instrument_overrides (user_id, instrument_id, alias_name, override_exposure_region)
         VALUES ($1, $2, 'Alice Apple', 'North America')`,
        [USER_A, instrAapl]
      );
      const tagRes = await client.query<{ id: string }>(
        `INSERT INTO public.user_tags (user_id, name, color_token)
         VALUES ($1, 'alice-tech', 'viz-2') RETURNING id`,
        [USER_A]
      );
      await client.query(
        `INSERT INTO public.instrument_tags (user_id, instrument_id, tag_id)
         VALUES ($1, $2, $3)`,
        [USER_A, instrAapl, tagRes.rows[0]!.id]
      );
    });

    const aliceHoldings = await getHoldings(
      USER_A,
      { exposureRegion: "North America" },
      { pool, now: new Date("2026-12-11T12:00:00Z") }
    );
    expect(aliceHoldings.items).toHaveLength(1);
    expect(aliceHoldings.items[0]!.displayName).toBe("Alice Apple");
    expect(aliceHoldings.items[0]!.tags.map((t) => t.name)).toEqual([
      "alice-tech",
    ]);

    const bobHoldings = await getHoldings(
      USER_B,
      {},
      { pool, now: new Date("2026-12-11T12:00:00Z") }
    );
    expect(bobHoldings.items).toHaveLength(1);
    expect(bobHoldings.items[0]!.displayName).toBe("Apple Inc.");
    expect(bobHoldings.items[0]!.effectiveExposureRegion).toBe("US");
    expect(bobHoldings.items[0]!.tags).toEqual([]);

    // User A cannot read/update/delete Bob's transaction or write into Bob's account
    await expect(
      getTransactionById(USER_A, bobTx.id, { pool })
    ).rejects.toMatchObject({ status: 404, code: "TRANSACTION_NOT_FOUND" });
    await expect(
      updateTransaction(USER_A, bobTx.id, { notes: "tamper" }, { pool })
    ).rejects.toMatchObject({ status: 404, code: "TRANSACTION_NOT_FOUND" });
    await expect(
      deleteTransaction(USER_A, bobTx.id, { pool })
    ).rejects.toMatchObject({ status: 404, code: "TRANSACTION_NOT_FOUND" });
    await expect(
      createTransaction(
        USER_A,
        {
          accountId: accountBIke,
          instrumentId: instrAapl,
          type: "BUY",
          executedAt: "2026-12-04T10:00:00Z",
          quantity: "1",
          unitPrice: "100",
          currency: "USD",
          fxRateToBase: "4.00",
        },
        { pool }
      )
    ).rejects.toMatchObject({ status: 404, code: "ACCOUNT_NOT_FOUND" });

    // Admin has zero visibility into User A/B accounts, transactions, or holdings
    expect(await listAccounts(ADMIN_ID, { pool })).toEqual([]);
    expect((await listTransactions(ADMIN_ID, {}, { pool })).items).toEqual([]);
    const adminHoldings = await getHoldings(ADMIN_ID, {}, { pool });
    expect(adminHoldings.items).toEqual([]);
    expect(toDecimal(adminHoldings.totalMarketValueBase).isZero()).toBe(true);
  });

  it("validates cross-account PATCH moves, empty own account 200 vs foreign account 404 on getHoldings", async () => {
    const emptyOwnAcc = await createAccount(
      USER_A,
      { name: "Empty IKZE", brokerType: "IKZE", currency: "PLN" },
      { pool }
    );

    const emptyHoldings = await getHoldings(
      USER_A,
      { accountId: emptyOwnAcc.id },
      { pool }
    );
    expect(emptyHoldings.items).toEqual([]);
    expect(emptyHoldings.totalMarketValueBase).toBe("0.0000");

    // Foreign accountId on getHoldings returns 404
    await expect(
      getHoldings(USER_A, { accountId: accountBIke }, { pool })
    ).rejects.toMatchObject({ status: 404, code: "ACCOUNT_NOT_FOUND" });

    // Moving a BUY out of accountAXtb when a SELL depends on it fails 422
    const txInXtb = await listTransactions(
      USER_A,
      { accountId: accountAXtb, instrumentId: instrVwce, type: "BUY" },
      { pool }
    );
    await expect(
      updateTransaction(
        USER_A,
        txInXtb.items[0]!.id,
        { accountId: emptyOwnAcc.id },
        { pool }
      )
    ).rejects.toMatchObject({ status: 422, code: "SPLIT_WITHOUT_OPEN_POSITION" });

    // Clean up empty account succeeds with 0 transactions
    const deleted = await deleteAccount(USER_A, emptyOwnAcc.id, { pool });
    expect(deleted.deleted).toBe(true);
  });
});
