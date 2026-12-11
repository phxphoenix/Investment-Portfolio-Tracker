import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  executeWithAdminContext,
  executeWithAuthContext,
  executeWithSyncContext,
  executeWithTenantContext,
  type QueryClientLike,
  type QueryPoolLike,
} from "@/db/rls";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const ADMIN_ID = "99999999-9999-4999-8999-999999999999";

interface TestDbHarness {
  runtimePool: QueryPoolLike;
  adminExec: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }>;
  close: () => Promise<void>;
}

async function createIsolatedTestDb(): Promise<TestDbHarness> {
  // Always prefer isolated PGlite PostgreSQL engine unless TEST_ADMIN_DATABASE_URL is explicitly provided
  const db = new PGlite();
  await db.waitReady;

  const migration01 = fs.readFileSync(
    path.resolve(process.cwd(), "drizzle/0001_initial_schema.sql"),
    "utf8"
  );
  const migration02 = fs.readFileSync(
    path.resolve(process.cwd(), "drizzle/0002_rls_and_roles.sql"),
    "utf8"
  );
  const migration03 = fs.readFileSync(
    path.resolve(process.cwd(), "drizzle/0003_seed_instruments.sql"),
    "utf8"
  );

  await db.exec(migration01);
  await db.exec(migration02);
  await db.exec(migration03);

  // Single-client pool (simulating max: 1 connection pool reuse!) running strictly as app_runtime (NOBYPASSRLS)
  const runtimeClient: QueryClientLike = {
    async query<T = Record<string, unknown>>(text: string, values?: unknown[]) {
      const normalized = text.trim().toUpperCase();
      if (normalized === "BEGIN") {
        await db.query("BEGIN");
        await db.query("SET LOCAL ROLE app_runtime");
        return { rows: [] as T[] };
      }
      const res = await db.query<T>(text, values);
      return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
    },
    release() {
      // Single shared connection simulates pool_mode = transaction max: 1 reuse
    },
  };

  return {
    runtimePool: {
      connect: async () => runtimeClient,
    },
    adminExec: async (sqlText: string, params?: unknown[]) => {
      const res = await db.query(sqlText, params);
      return { rows: res.rows };
    },
    close: async () => {
      await db.close();
    },
  };
}

describe("PostgreSQL FORCE ROW LEVEL SECURITY isolation (app_runtime NOBYPASSRLS)", () => {
  let harness: TestDbHarness;
  let instrId: string;
  let accountAId: string;
  let accountBId: string;
  let txBId: string;
  let tagBId: string;

  beforeAll(async () => {
    harness = await createIsolatedTestDb();

    // Seed users via auth scope
    await executeWithAuthContext(harness.runtimePool, async (client) => {
      await client.query(
        `INSERT INTO public.users (id, email, name, role) VALUES
          ($1, 'alice@example.com', 'Alice', 'USER'),
          ($2, 'bob@example.com', 'Bob', 'USER'),
          ($3, 'admin@example.com', 'Admin', 'ADMIN')`,
        [USER_A, USER_B, ADMIN_ID]
      );
    });

    // Fetch a seeded instrument
    const { rows: instrRows } = await harness.adminExec(
      `SELECT id FROM public.instruments WHERE ticker = 'VWCE.DE' LIMIT 1`
    );
    instrId = (instrRows[0] as { id: string }).id;

    // Seed User A account
    await executeWithTenantContext(harness.runtimePool, USER_A, async (client) => {
      const res = await client.query<{ id: string }>(
        `INSERT INTO public.accounts (user_id, name, broker_type, currency)
         VALUES ($1, 'Alice XTB', 'XTB', 'PLN') RETURNING id`,
        [USER_A]
      );
      accountAId = res.rows[0]!.id;
    });

    // Seed User B account, transaction, override, and tag
    await executeWithTenantContext(harness.runtimePool, USER_B, async (client) => {
      const accRes = await client.query<{ id: string }>(
        `INSERT INTO public.accounts (user_id, name, broker_type, currency)
         VALUES ($1, 'Bob IKE', 'IKE', 'PLN') RETURNING id`,
        [USER_B]
      );
      accountBId = accRes.rows[0]!.id;

      const txRes = await client.query<{ id: string }>(
        `INSERT INTO public.transactions
         (user_id, account_id, instrument_id, type, executed_at, quantity, unit_price, currency, fx_rate_to_base, fee)
         VALUES ($1, $2, $3, 'BUY', '2026-12-01T10:00:00Z', '10.0000000000', '100.00000000', 'EUR', '4.30000000', '0.0000')
         RETURNING id`,
        [USER_B, accountBId, instrId]
      );
      txBId = txRes.rows[0]!.id;

      await client.query(
        `INSERT INTO public.user_instrument_overrides (user_id, instrument_id, override_exposure_region)
         VALUES ($1, $2, 'Bob Custom Region')`,
        [USER_B, instrId]
      );

      const tagRes = await client.query<{ id: string }>(
        `INSERT INTO public.user_tags (user_id, name, color_token)
         VALUES ($1, 'bob-retirement', 'viz-1') RETURNING id`,
        [USER_B]
      );
      tagBId = tagRes.rows[0]!.id;

      await client.query(
        `INSERT INTO public.instrument_tags (user_id, instrument_id, tag_id)
         VALUES ($1, $2, $3)`,
        [USER_B, instrId, tagBId]
      );
    });
  });

  afterAll(async () => {
    await harness.close();
  });

  it("enforces NOBYPASSRLS on app_runtime and FORCE ROW LEVEL SECURITY on all 5 tenant portfolio tables", async () => {
    const { rows: roleRows } = await harness.adminExec(
      `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'app_runtime'`
    );
    expect(roleRows[0]).toEqual({ rolsuper: false, rolbypassrls: false });

    const { rows: tableRows } = await harness.adminExec(
      `SELECT relname, relrowsecurity, relforcerowsecurity
       FROM pg_class
       WHERE relnamespace = 'public'::regnamespace
         AND relname IN ('accounts', 'transactions', 'user_instrument_overrides', 'user_tags', 'instrument_tags')
       ORDER BY relname`
    );
    expect(tableRows).toHaveLength(5);
    for (const row of tableRows as Array<{
      relname: string;
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
    }>) {
      expect(row.relrowsecurity).toBe(true);
      expect(row.relforcerowsecurity).toBe(true);
    }
  });

  it("blocks cross-tenant reads, writes, updates, deletes, and composite FK linking under User A context", async () => {
    await executeWithTenantContext(harness.runtimePool, USER_A, async (client) => {
      // Cannot read Bob's records even by explicit primary key
      const accRead = await client.query(
        `SELECT id FROM public.accounts WHERE id = $1`,
        [accountBId]
      );
      expect(accRead.rows).toHaveLength(0);

      const txRead = await client.query(
        `SELECT id FROM public.transactions WHERE id = $1`,
        [txBId]
      );
      expect(txRead.rows).toHaveLength(0);

      const ovrRead = await client.query(
        `SELECT id FROM public.user_instrument_overrides WHERE user_id = $1`,
        [USER_B]
      );
      expect(ovrRead.rows).toHaveLength(0);

      const tagRead = await client.query(
        `SELECT id FROM public.user_tags WHERE id = $1`,
        [tagBId]
      );
      expect(tagRead.rows).toHaveLength(0);

      // UPDATE / DELETE targeting Bob's IDs affect 0 rows
      const delRes = await client.query(
        `DELETE FROM public.transactions WHERE id = $1`,
        [txBId]
      );
      expect(delRes.rowCount).toBe(0);
    });

    // Cross-tenant INSERT with Bob's user_id fails with 42501 RLS violation
    await expect(
      executeWithTenantContext(harness.runtimePool, USER_A, async (client) => {
        await client.query(
          `INSERT INTO public.accounts (user_id, name, broker_type, currency)
           VALUES ($1, 'Spoofed', 'XTB', 'PLN')`,
          [USER_B]
        );
      })
    ).rejects.toMatchObject({ code: "42501" });

    // Composite FK blocks linking Alice's transaction to Bob's account
    await expect(
      executeWithTenantContext(harness.runtimePool, USER_A, async (client) => {
        await client.query(
          `INSERT INTO public.transactions
           (user_id, account_id, instrument_id, type, executed_at, quantity, unit_price, currency, fx_rate_to_base)
           VALUES ($1, $2, $3, 'BUY', '2026-12-01T10:00:00Z', '1', '10', 'EUR', '4.3')`,
          [USER_A, accountBId, instrId]
        );
      })
    ).rejects.toMatchObject({ code: "23503" });

    // Composite FK blocks linking Alice's instrument to Bob's tag
    await expect(
      executeWithTenantContext(harness.runtimePool, USER_A, async (client) => {
        await client.query(
          `INSERT INTO public.instrument_tags (user_id, instrument_id, tag_id)
           VALUES ($1, $2, $3)`,
          [USER_A, instrId, tagBId]
        );
      })
    ).rejects.toMatchObject({ code: "23503" });
  });

  it("fails closed when app.user_id is unset or empty, and prevents max:1 pool reuse leakage", async () => {
    // 1. Run User A context first on max:1 shared connection
    await executeWithTenantContext(harness.runtimePool, USER_A, async (client) => {
      const own = await client.query(`SELECT id FROM public.accounts WHERE id = $1`, [
        accountAId,
      ]);
      expect(own.rows).toHaveLength(1);
    });

    // 2. Immediately run transaction WITHOUT app.user_id on the exact same connection
    const client = await harness.runtimePool.connect();
    try {
      await client.query("BEGIN");
      const acc = await client.query(`SELECT id FROM public.accounts`);
      expect(acc.rows).toHaveLength(0);

      await client.query(`SELECT set_config('app.user_id', '', true)`);
      const tx = await client.query(`SELECT id FROM public.transactions`);
      expect(tx.rows).toHaveLength(0);

      await expect(
        client.query(
          `INSERT INTO public.accounts (user_id, name, broker_type, currency)
           VALUES ($1, 'NoContext', 'XTB', 'PLN')`,
          [USER_A]
        )
      ).rejects.toMatchObject({ code: "42501" });
      await client.query("COMMIT");
    } finally {
      client.release();
    }
  });

  it("enforces Privacy-by-Design Admin isolation and append-only admin_audit_logs", async () => {
    let logId = "";
    await executeWithAdminContext(
      harness.runtimePool,
      "admin_directory",
      async (client) => {
        // Admin cannot read ANY tenant portfolio data
        const accountsRes = await client.query(`SELECT id FROM public.accounts`);
        expect(accountsRes.rows).toHaveLength(0);

        const txRes = await client.query(`SELECT id FROM public.transactions`);
        expect(txRes.rows).toHaveLength(0);

        // Admin CAN insert & read immutable audit logs
        const auditRes = await client.query<{ id: string }>(
          `INSERT INTO public.admin_audit_logs (admin_user_id, action, target_type, target_id)
           VALUES ($1, 'INVITE_CREATE', 'invite_codes', 'inv-1') RETURNING id`,
          [ADMIN_ID]
        );
        logId = auditRes.rows[0]!.id;
      }
    );

    // Admin CANNOT UPDATE or DELETE admin_audit_logs (revoked + zero policies)
    await expect(
      executeWithAdminContext(
        harness.runtimePool,
        "admin_directory",
        async (client) => {
          await client.query(
            `UPDATE public.admin_audit_logs SET action = 'TAMPERED' WHERE id = $1`,
            [logId]
          );
        }
      )
    ).rejects.toMatchObject({ code: "42501" });

    await expect(
      executeWithAdminContext(
        harness.runtimePool,
        "admin_directory",
        async (client) => {
          await client.query(
            `DELETE FROM public.admin_audit_logs WHERE id = $1`,
            [logId]
          );
        }
      )
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("returns non-PII distinct active instrument IDs via get_distinct_active_instrument_ids()", async () => {
    await executeWithSyncContext(harness.runtimePool, async (client) => {
      const res = await client.query<{ instrument_id: string }>(
        `SELECT instrument_id FROM public.get_distinct_active_instrument_ids()`
      );
      expect(res.rows.map((r) => r.instrument_id)).toContain(instrId);
    });
  });
});
