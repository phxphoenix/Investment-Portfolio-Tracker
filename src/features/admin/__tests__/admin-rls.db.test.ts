import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type AdminScope,
  drizzleFromClient,
  executeWithAdminContext,
  executeWithAuthContext,
  executeWithSyncContext,
  executeWithTenantContext,
  type QueryClientLike,
  type QueryPoolLike,
} from "@/db/rls";
import { hashInviteCode, normalizeInviteCode } from "@/features/auth/server/invite-utils";
import {
  type AdminTransactionRunner,
  createAdminInstrument,
  createAdminInvite,
  getDataHealthSummary,
  listAdminAuditLogs,
  listAdminInstruments,
  listAdminInvites,
  listAdminUsers,
  revokeAdminInvite,
  updateAdminInstrument,
  updateAdminUser,
} from "@/features/admin/server/admin-service";
import { ApiError } from "@/lib/api-error";

const INVESTOR_ID = "11111111-1111-4111-8111-111111111111";
const ADMIN_ID = "99999999-9999-4999-8999-999999999999";

interface TestDbHarness {
  runtimePool: QueryPoolLike;
  adminRunner: AdminTransactionRunner;
  close: () => Promise<void>;
}

async function createIsolatedAdminTestDb(): Promise<TestDbHarness> {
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

  const runtimeClient: QueryClientLike = {
    async query<T = Record<string, unknown>>(
      textOrConfig:
        | string
        | { text: string; values?: unknown[]; rowMode?: "array" },
      values?: unknown[]
    ) {
      const sqlText =
        typeof textOrConfig === "string" ? textOrConfig : textOrConfig.text;
      const params =
        typeof textOrConfig === "string"
          ? values
          : (textOrConfig.values ?? values);
      const rowMode =
        typeof textOrConfig === "string" ? undefined : textOrConfig.rowMode;

      const normalized = sqlText.trim().toUpperCase();
      if (normalized === "BEGIN") {
        await db.query("BEGIN");
        await db.query("SET LOCAL ROLE app_runtime");
        return { rows: [] as T[] };
      }
      const res = await db.query<T>(sqlText, params, {
        rowMode: rowMode === "array" ? "array" : "object",
      });
      return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
    },
    release() {
      // Single connection simulates pool_mode = transaction reuse
    },
  };

  const runtimePool: QueryPoolLike = {
    connect: async () => runtimeClient,
  };

  const adminRunner: AdminTransactionRunner = async <T>(
    scope: AdminScope,
    fn: (
      dbTx: ReturnType<typeof drizzleFromClient>,
      client: QueryClientLike
    ) => Promise<T>
  ) => {
    return executeWithAdminContext(runtimePool, scope, async (client) => {
      const tx = drizzleFromClient(client);
      return fn(tx, client);
    });
  };

  return {
    runtimePool,
    adminRunner,
    close: async () => {
      await db.close();
    },
  };
}

describe("Admin Privacy-by-Design RLS, Audit Log Immutability & Governance DB Suite (AC-16)", () => {
  let harness: TestDbHarness;
  let seededInstrumentId: string;

  beforeAll(async () => {
    harness = await createIsolatedAdminTestDb();

    // Seed Investor & Admin via auth scope
    await executeWithAuthContext(harness.runtimePool, async (client) => {
      await client.query(
        `INSERT INTO public.users (id, email, name, role, tier, status) VALUES
          ($1, 'investor@example.com', 'Investor One', 'USER', 'FREE', 'ACTIVE'),
          ($2, 'admin@example.com', 'Platform Admin', 'ADMIN', 'PRO', 'ACTIVE')`,
        [INVESTOR_ID, ADMIN_ID]
      );
    });

    // Grab one seeded instrument
    const instruments = await listAdminInstruments(
      { includeInactive: false, limit: 10 },
      harness.adminRunner
    );
    seededInstrumentId = instruments[0]!.id;

    // Seed private tenant portfolio data for Investor
    await executeWithTenantContext(
      harness.runtimePool,
      INVESTOR_ID,
      async (client) => {
        const accRes = await client.query<{ id: string }>(
          `INSERT INTO public.accounts (user_id, name, broker_type, currency)
           VALUES ($1, 'Private XTB', 'XTB', 'PLN') RETURNING id`,
          [INVESTOR_ID]
        );
        const accountId = accRes.rows[0]!.id;
        await client.query(
          `INSERT INTO public.transactions
             (user_id, account_id, instrument_id, type, executed_at, quantity, unit_price, currency, fx_rate_to_base)
           VALUES
             ($1, $2, $3, 'BUY', now(), '10.00000000', '120.50000000', 'EUR', '4.30000000')`,
          [INVESTOR_ID, accountId, seededInstrumentId]
        );
        await client.query(
          `INSERT INTO public.user_tags (user_id, name, color_token)
           VALUES ($1, 'Secret Retirement', 'viz-1')`,
          [INVESTOR_ID]
        );
      }
    );

    // Seed one sync_job + market_quote via sync scope
    await executeWithSyncContext(harness.runtimePool, async (client) => {
      await client.query(
        `INSERT INTO public.sync_jobs (job_type, provider, status, fetched_count, failed_count, triggered_by, finished_at)
         VALUES ('FULL', 'yahoo_finance,crypto_composite,nbp_table_a', 'SUCCESS', 1, 0, 'cron', now())`
      );
      await client.query(
        `INSERT INTO public.market_quotes (instrument_id, price, currency, as_of, source)
         VALUES ($1, '125.00000000', 'EUR', now(), 'yahoo_finance')`,
        [seededInstrumentId]
      );
    });
  });

  afterAll(async () => {
    await harness.close();
  });

  it("enforces zero tenant portfolio leakage under admin_catalog and admin_directory scopes (AC-16)", async () => {
    for (const scope of ["admin_catalog", "admin_directory"] as const) {
      await executeWithAdminContext(harness.runtimePool, scope, async (client) => {
        const acc = await client.query(`SELECT * FROM public.accounts`);
        const txs = await client.query(`SELECT * FROM public.transactions`);
        const tags = await client.query(`SELECT * FROM public.user_tags`);
        const overrides = await client.query(
          `SELECT * FROM public.user_instrument_overrides`
        );
        const itags = await client.query(`SELECT * FROM public.instrument_tags`);

        expect(acc.rows).toHaveLength(0);
        expect(txs.rows).toHaveLength(0);
        expect(tags.rows).toHaveLength(0);
        expect(overrides.rows).toHaveLength(0);
        expect(itags.rows).toHaveLength(0);
      });
    }
  });

  it("allows ADMIN to create and update global instruments and appends immutable audit logs", async () => {
    const created = await createAdminInstrument(
      ADMIN_ID,
      {
        ticker: "CUSTOMETF.DE",
        mic: "XETR",
        isin: "IE00B4L5YC18",
        name: "Custom Emerging Markets UCITS ETF",
        assetClass: "ETF",
        listingCountry: "DE",
        exposureRegion: "Emerging Markets",
        currency: "EUR",
        providerSymbolMap: { yahoo: "CUSTOMETF.DE" },
        isActive: true,
        verified: true,
      },
      "trace-inst-create",
      harness.adminRunner
    );

    expect(created.ticker).toBe("CUSTOMETF.DE");
    expect(created.mic).toBe("XETR");

    const updated = await updateAdminInstrument(
      ADMIN_ID,
      created.id,
      { isActive: false, name: "Custom Emerging Markets UCITS ETF (Delisted)" },
      "trace-inst-update",
      harness.adminRunner
    );
    expect(updated.isActive).toBe(false);
    expect(updated.name).toContain("Delisted");

    const auditPage = await listAdminAuditLogs(
      { limit: 20, offset: 0 },
      harness.adminRunner
    );
    const actions = auditPage.items.map((a) => a.action);
    expect(actions).toContain("INSTRUMENT_CREATED");
    expect(actions).toContain("INSTRUMENT_DELISTED");
  });

  it("enforces admin_audit_logs append-only immutability (UPDATE/DELETE rejected by PostgreSQL)", async () => {
    await expect(
      executeWithAdminContext(
        harness.runtimePool,
        "admin_directory",
        async (client) => {
          await client.query(
            `UPDATE public.admin_audit_logs SET action = 'TAMPERED'`
          );
        }
      )
    ).rejects.toThrow();

    await expect(
      executeWithAdminContext(
        harness.runtimePool,
        "admin_directory",
        async (client) => {
          await client.query(`DELETE FROM public.admin_audit_logs`);
        }
      )
    ).rejects.toThrow();
  });

  it("governs user status/tier without exposing portfolio fields and blocks self-suspension/self-demotion", async () => {
    const users = await listAdminUsers({}, harness.adminRunner);
    expect(users.length).toBe(2);
    const investor = users.find((u) => u.id === INVESTOR_ID)!;
    expect(investor).toMatchObject({
      email: "investor@example.com",
      role: "USER",
      tier: "FREE",
      planTier: "FREE",
      status: "ACTIVE",
    });
    // Ensure zero portfolio fields exist on DTO
    expect("accounts" in investor).toBe(false);
    expect("transactions" in investor).toBe(false);
    expect("holdings" in investor).toBe(false);

    // Upgrade investor to PRO and suspend
    const updated = await updateAdminUser(
      ADMIN_ID,
      INVESTOR_ID,
      { status: "SUSPENDED", tier: "PRO" },
      "trace-user-upd",
      harness.adminRunner
    );
    expect(updated.status).toBe("SUSPENDED");
    expect(updated.tier).toBe("PRO");

    // Self-suspension must be rejected
    await expect(
      updateAdminUser(
        ADMIN_ID,
        ADMIN_ID,
        { status: "SUSPENDED" },
        "trace-self-susp",
        harness.adminRunner
      )
    ).rejects.toThrow(ApiError);

    // Self-demotion must be rejected
    await expect(
      updateAdminUser(
        ADMIN_ID,
        ADMIN_ID,
        { role: "USER" },
        "trace-self-demote",
        harness.adminRunner
      )
    ).rejects.toThrow(ApiError);
  });

  it("generates hashed invite codes, returns plaintext once, and supports revocation with audit logs", async () => {
    const created = await createAdminInvite(
      ADMIN_ID,
      { maxUses: 1, expiresInDays: 14, note: "Beta wave 1" },
      "trace-inv-create",
      harness.adminRunner
    );

    expect(created.plaintextCode).toMatch(/^INV-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    expect(created.invite.status).toBe("ACTIVE");
    expect(created.invite.codePrefix).toBe(created.plaintextCode.slice(0, 8));

    // Confirm DB stores only SHA-256 hash
    const expectedHash = hashInviteCode(normalizeInviteCode(created.plaintextCode));
    await executeWithAdminContext(
      harness.runtimePool,
      "admin_directory",
      async (client) => {
        const res = await client.query<{ code_hash: string }>(
          `SELECT code_hash FROM public.invite_codes WHERE id = $1`,
          [created.invite.id]
        );
        expect(res.rows[0]?.code_hash).toBe(expectedHash);
      }
    );

    const revoked = await revokeAdminInvite(
      ADMIN_ID,
      created.invite.id,
      "trace-inv-revoke",
      harness.adminRunner
    );
    expect(revoked.status).toBe("REVOKED");
    expect(revoked.revokedAt).not.toBeNull();

    const invites = await listAdminInvites(harness.adminRunner);
    expect(invites.some((i) => i.id === created.invite.id && i.status === "REVOKED")).toBe(
      true
    );
  });

  it("revokes all active public.sessions rows for a suspended user and logs USER_SUSPENDED with revokedSessionsCount (SEC-03)", async () => {
    const expiresAt = new Date(Date.now() + 3_600_000).toISOString();

    await executeWithAuthContext(harness.runtimePool, async (client) => {
      await client.query(
        `UPDATE public.users SET status = 'ACTIVE' WHERE id = $1`,
        [INVESTOR_ID]
      );
      await client.query(
        `DELETE FROM public.sessions WHERE user_id IN ($1, $2)`,
        [INVESTOR_ID, ADMIN_ID]
      );
      await client.query(
        `INSERT INTO public.sessions (user_id, token, expires_at) VALUES
          ($1, 'investor-session-token-1', $3),
          ($1, 'investor-session-token-2', $3),
          ($2, 'admin-session-token-1', $3)`,
        [INVESTOR_ID, ADMIN_ID, expiresAt]
      );
    });

    // Non-suspension governance updates must leave active sessions intact,
    // and admin_directory must remain unable to SELECT session tokens.
    await updateAdminUser(
      ADMIN_ID,
      INVESTOR_ID,
      { tier: "FREE" },
      "trace-tier-only-sec03",
      harness.adminRunner
    );
    await executeWithAdminContext(
      harness.runtimePool,
      "admin_directory",
      async (client) => {
        const readable = await client.query(`SELECT id FROM public.sessions`);
        expect(readable.rows).toHaveLength(0);
      }
    );
    await executeWithAuthContext(harness.runtimePool, async (client) => {
      const beforeSuspend = await client.query<{ id: string }>(
        `SELECT id FROM public.sessions WHERE user_id = $1`,
        [INVESTOR_ID]
      );
      expect(beforeSuspend.rows).toHaveLength(2);
    });

    const suspended = await updateAdminUser(
      ADMIN_ID,
      INVESTOR_ID,
      { status: "SUSPENDED" },
      "trace-suspend-sec03",
      harness.adminRunner
    );
    expect(suspended.status).toBe("SUSPENDED");

    await executeWithAuthContext(harness.runtimePool, async (client) => {
      const investorSessions = await client.query<{ id: string }>(
        `SELECT id FROM public.sessions WHERE user_id = $1`,
        [INVESTOR_ID]
      );
      expect(investorSessions.rows).toHaveLength(0);

      const adminSessions = await client.query<{ id: string }>(
        `SELECT id FROM public.sessions WHERE user_id = $1`,
        [ADMIN_ID]
      );
      expect(adminSessions.rows).toHaveLength(1);
    });

    const auditPage = await listAdminAuditLogs(
      { action: "USER_SUSPENDED", targetType: "user", limit: 10, offset: 0 },
      harness.adminRunner
    );
    const matchingLog = auditPage.items.find(
      (entry) =>
        entry.targetId === INVESTOR_ID &&
        entry.correlationId === "trace-suspend-sec03"
    );
    expect(matchingLog).toBeDefined();
    expect(matchingLog?.action).toBe("USER_SUSPENDED");
    expect(matchingLog?.metadata).toMatchObject({
      status: "SUSPENDED",
      revokedSessionsCount: 2,
    });
  });

  it("returns deduplicated data health metrics without leaking tenant PII (AC-12, AC-13)", async () => {
    const health = await getDataHealthSummary(harness.adminRunner);
    expect(health.activeDistinctTickers).toBe(1);
    expect(health.freshQuotesCount).toBe(1);
    expect(health.staleQuotesCount).toBe(0);
    expect(health.recentJobs.length).toBeGreaterThanOrEqual(1);
    expect(health.recentJobs[0]?.status).toBe("SUCCESS");
  });
});
