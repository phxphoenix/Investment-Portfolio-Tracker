import { describe, expect, it, vi } from "vitest";
import {
  executeWithAdminContext,
  executeWithAuthContext,
  executeWithSyncContext,
  executeWithTenantContext,
  type QueryClientLike,
} from "@/db/rls";

function createMockClient() {
  const calls: Array<{ text: string; values?: unknown[] }> = [];
  const client: QueryClientLike = {
    query: vi.fn(async (text: string, values?: unknown[]) => {
      calls.push({ text, values });
      return { rows: [] };
    }),
    release: vi.fn(),
  };
  return { client, calls };
}

describe("RLS transaction context wrappers", () => {
  it("sets transaction-local app.user_id and commits on success", async () => {
    const { client, calls } = createMockClient();
    const pool = { connect: vi.fn(async () => client) };
    const tenantId = "11111111-1111-4111-8111-111111111111";

    const result = await executeWithTenantContext(pool, tenantId, async (tx) => {
      await tx.query("SELECT 1");
      return "ok";
    });

    expect(result).toBe("ok");
    expect(calls[0]?.text).toBe("BEGIN");
    expect(calls[1]?.text).toBe("SELECT set_config('app.user_id', $1, true)");
    expect(calls[1]?.values).toEqual([tenantId]);
    expect(calls[2]?.text).toBe("SELECT 1");
    expect(calls[3]?.text).toBe("COMMIT");
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it("rejects non-UUID userId before opening a DB connection", async () => {
    const pool = { connect: vi.fn() };
    await expect(
      executeWithTenantContext(pool, "not-a-uuid", async () => "nope")
    ).rejects.toThrow(/Invalid tenant UUID/);
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("rolls back and releases client when tenant callback throws", async () => {
    const { client, calls } = createMockClient();
    const pool = { connect: vi.fn(async () => client) };
    const tenantId = "22222222-2222-4222-8222-222222222222";

    await expect(
      executeWithTenantContext(pool, tenantId, async () => {
        throw new Error("boom");
      })
    ).rejects.toThrow("boom");

    expect(calls.map((c) => c.text)).toEqual([
      "BEGIN",
      "SELECT set_config('app.user_id', $1, true)",
      "ROLLBACK",
    ]);
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it("binds strict system_scope values for auth, admin, and market_sync without app.user_id", async () => {
    const { client: authClient, calls: authCalls } = createMockClient();
    await executeWithAuthContext(
      { connect: async () => authClient },
      async () => true
    );
    expect(authCalls[1]).toEqual({
      text: "SELECT set_config('app.system_scope', $1, true)",
      values: ["auth"],
    });

    const { client: adminClient, calls: adminCalls } = createMockClient();
    await executeWithAdminContext(
      { connect: async () => adminClient },
      "admin_directory",
      async () => true
    );
    expect(adminCalls[1]).toEqual({
      text: "SELECT set_config('app.system_scope', $1, true)",
      values: ["admin_directory"],
    });

    const { client: syncClient, calls: syncCalls } = createMockClient();
    await executeWithSyncContext(
      { connect: async () => syncClient },
      async () => true
    );
    expect(syncCalls[1]).toEqual({
      text: "SELECT set_config('app.system_scope', $1, true)",
      values: ["market_sync"],
    });
  });
});
