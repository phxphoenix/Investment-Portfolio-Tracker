import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  drizzleFromClient,
  executeWithAuthContext,
  executeWithTenantContext,
  type QueryClientLike,
  type QueryPoolLike,
} from "@/db/rls";
import {
  createUserTag,
  deleteInstrumentOverride,
  deleteUserTag,
  getEffectiveInstrumentById,
  listEffectiveInstruments,
  listUserTags,
  setInstrumentTags,
  updateUserTag,
  upsertInstrumentOverride,
} from "@/features/taxonomy/server/repository";
import { ApiError } from "@/lib/api-error";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";

interface TestDbHarness {
  runtimePool: QueryPoolLike;
  adminExec: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }>;
  close: () => Promise<void>;
}

async function createIsolatedTestDb(): Promise<TestDbHarness> {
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
        | { text: string; values?: unknown[]; rowMode?: "array" | "object" },
      values?: unknown[]
    ) {
      const sqlText =
        typeof textOrConfig === "string" ? textOrConfig : textOrConfig.text;
      const params =
        typeof textOrConfig === "string"
          ? values
          : (values ?? textOrConfig.values);
      const rowMode =
        typeof textOrConfig === "string" ? undefined : textOrConfig.rowMode;

      const normalized = sqlText.trim().toUpperCase();
      if (normalized === "BEGIN") {
        await db.query("BEGIN");
        await db.query("SET LOCAL ROLE app_runtime");
        return { rows: [] as T[] };
      }
      const res = await db.query<T>(
        sqlText,
        params,
        rowMode === "array" ? { rowMode: "array" } : undefined
      );
      return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
    },
    release() {},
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

describe("Taxonomy repository & PostgreSQL RLS isolation (AC-07, AC-15)", () => {
  let harness: TestDbHarness;
  let vwceId: string;

  beforeAll(async () => {
    harness = await createIsolatedTestDb();

    await executeWithAuthContext(harness.runtimePool, async (client) => {
      await client.query(
        `INSERT INTO public.users (id, email, name, role) VALUES
          ($1, 'alice-tax@example.com', 'Alice', 'USER'),
          ($2, 'bob-tax@example.com', 'Bob', 'USER')`,
        [USER_A, USER_B]
      );
    });

    const { rows } = await harness.adminExec(
      `SELECT id FROM public.instruments WHERE ticker = 'VWCE.DE' LIMIT 1`
    );
    vwceId = (rows[0] as { id: string }).id;
  });

  afterAll(async () => {
    await harness.close();
  });

  it("isolates User A metadata overrides from User B and preserves Global Dictionary (AC-07)", async () => {
    // User A upserts an override for VWCE.DE
    const updatedForA = await executeWithTenantContext(
      harness.runtimePool,
      USER_A,
      async (client) => {
        const db = drizzleFromClient(client);
        return upsertInstrumentOverride(db, USER_A, vwceId, {
          aliasName: "Alice All-World",
          overrideAssetClass: "STOCK",
          overrideExposureRegion: "Developed Markets",
          notes: "Long-term IKE core",
        });
      }
    );

    expect(updatedForA.hasOverride).toBe(true);
    expect(updatedForA.displayName).toBe("Alice All-World");
    expect(updatedForA.assetClass).toBe("STOCK");
    expect(updatedForA.exposureRegion).toBe("Developed Markets");
    expect(updatedForA.globalDefaults.assetClass).toBe("ETF");
    expect(updatedForA.globalDefaults.exposureRegion).toBe("Global");

    // User B sees untouched global defaults and zero overrides
    const viewForB = await executeWithTenantContext(
      harness.runtimePool,
      USER_B,
      async (client) => {
        const db = drizzleFromClient(client);
        return getEffectiveInstrumentById(db, USER_B, vwceId);
      }
    );

    expect(viewForB).not.toBeNull();
    expect(viewForB!.hasOverride).toBe(false);
    expect(viewForB!.displayName).toBe(viewForB!.globalDefaults.name);
    expect(viewForB!.assetClass).toBe("ETF");
    expect(viewForB!.exposureRegion).toBe("Global");
    expect(viewForB!.override).toBeNull();

    // User A resets override -> global defaults restored
    const resetForA = await executeWithTenantContext(
      harness.runtimePool,
      USER_A,
      async (client) => {
        const db = drizzleFromClient(client);
        return deleteInstrumentOverride(db, USER_A, vwceId);
      }
    );
    expect(resetForA.hasOverride).toBe(false);
    expect(resetForA.displayName).toBe(resetForA.globalDefaults.name);
    expect(resetForA.exposureRegion).toBe("Global");
  });

  it("isolates custom tags and blocks cross-tenant tag attachment or mutation (AC-07, AC-15)", async () => {
    // User A creates a tag and attaches it to VWCE.DE
    const tagA = await executeWithTenantContext(
      harness.runtimePool,
      USER_A,
      async (client) => {
        const db = drizzleFromClient(client);
        const created = await createUserTag(db, USER_A, {
          name: "retirement",
          colorToken: "viz-1",
        });
        await setInstrumentTags(db, USER_A, vwceId, [created.id]);
        return created;
      }
    );

    // User A sees the tag with count 1 and sees it on VWCE.DE
    const [tagsA, instrListA] = await executeWithTenantContext(
      harness.runtimePool,
      USER_A,
      async (client) => {
        const db = drizzleFromClient(client);
        const t = await listUserTags(db, USER_A);
        const i = await listEffectiveInstruments(db, USER_A, {
          q: "VWCE",
          tagId: tagA.id,
          overriddenOnly: false,
          limit: 50,
        });
        return [t, i] as const;
      }
    );
    expect(tagsA).toHaveLength(1);
    expect(tagsA[0]!.instrumentCount).toBe(1);
    expect(instrListA).toHaveLength(1);
    expect(instrListA[0]!.tags.map((t) => t.id)).toEqual([tagA.id]);

    // User B sees 0 tags and can create a tag with the exact same name
    const tagB = await executeWithTenantContext(
      harness.runtimePool,
      USER_B,
      async (client) => {
        const db = drizzleFromClient(client);
        const existing = await listUserTags(db, USER_B);
        expect(existing).toHaveLength(0);
        return createUserTag(db, USER_B, {
          name: "retirement",
          colorToken: "viz-3",
        });
      }
    );
    expect(tagB.name).toBe("retirement");

    // User A CANNOT attach User B's tagId (404 TAG_NOT_FOUND)
    await expect(
      executeWithTenantContext(harness.runtimePool, USER_A, async (client) => {
        const db = drizzleFromClient(client);
        await setInstrumentTags(db, USER_A, vwceId, [tagB.id]);
      })
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof ApiError && err.status === 404
    );

    // User A CANNOT update or delete User B's tagId
    await expect(
      executeWithTenantContext(harness.runtimePool, USER_A, async (client) => {
        const db = drizzleFromClient(client);
        await updateUserTag(db, USER_A, tagB.id, { name: "hijacked" });
      })
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof ApiError && err.status === 404
    );

    await expect(
      executeWithTenantContext(harness.runtimePool, USER_A, async (client) => {
        const db = drizzleFromClient(client);
        await deleteUserTag(db, USER_A, tagB.id);
      })
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof ApiError && err.status === 404
    );

    // Duplicate case-insensitive tag name for same user raises 409 TAG_ALREADY_EXISTS
    await expect(
      executeWithTenantContext(harness.runtimePool, USER_A, async (client) => {
        const db = drizzleFromClient(client);
        await createUserTag(db, USER_A, {
          name: "RETIREMENT",
          colorToken: "viz-2",
        });
      })
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof ApiError &&
        err.status === 409 &&
        err.code === "TAG_ALREADY_EXISTS"
    );
  });
});
