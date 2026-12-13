import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import type { PoolClient } from "pg";
import * as schema from "@/db/schema";
import { withSpan } from "@/lib/otel";

export type DbSchema = typeof schema;
export type TenantDb = NodePgDatabase<DbSchema>;

export interface QueryResultLike<T = Record<string, unknown>> {
  rows: T[];
  rowCount?: number | null;
}

export interface QueryClientLike {
  query<T = Record<string, unknown>>(
    textOrConfig:
      | string
      | { text: string; values?: unknown[]; rowMode?: "array" | undefined },
    values?: unknown[]
  ): Promise<QueryResultLike<T>>;
  release(err?: Error | boolean): void;
}

export interface QueryPoolLike {
  connect(): Promise<QueryClientLike>;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type AdminScope = "admin_catalog" | "admin_directory";

export function assertValidUuid(value: string, label = "tenant UUID"): string {
  const trimmed = value.trim();
  if (!UUID_REGEX.test(trimmed)) {
    throw new Error(`Invalid ${label}`);
  }
  return trimmed;
}

async function runInScopedTransaction<T>(
  pool: QueryPoolLike,
  spanName: string,
  settingKey: "app.user_id" | "app.system_scope",
  settingValue: string,
  fn: (client: QueryClientLike) => Promise<T>
): Promise<T> {
  return withSpan(
    spanName,
    { "db.rls.setting": settingKey },
    async () => {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(`SELECT set_config('${settingKey}', $1, true)`, [
          settingValue,
        ]);
        const result = await fn(client);
        await client.query("COMMIT");
        return result;
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    }
  );
}

export async function executeWithTenantContext<T>(
  pool: QueryPoolLike,
  userId: string,
  fn: (client: QueryClientLike) => Promise<T>
): Promise<T> {
  const validUserId = assertValidUuid(userId, "tenant UUID");
  return runInScopedTransaction(
    pool,
    "db.rls.tenant_transaction",
    "app.user_id",
    validUserId,
    fn
  );
}

export async function executeWithAuthContext<T>(
  pool: QueryPoolLike,
  fn: (client: QueryClientLike) => Promise<T>
): Promise<T> {
  return runInScopedTransaction(
    pool,
    "db.rls.auth_transaction",
    "app.system_scope",
    "auth",
    fn
  );
}

export async function executeWithAdminContext<T>(
  pool: QueryPoolLike,
  scope: AdminScope,
  fn: (client: QueryClientLike) => Promise<T>
): Promise<T> {
  return runInScopedTransaction(
    pool,
    "db.rls.admin_transaction",
    "app.system_scope",
    scope,
    fn
  );
}

export async function executeWithSyncContext<T>(
  pool: QueryPoolLike,
  fn: (client: QueryClientLike) => Promise<T>
): Promise<T> {
  return runInScopedTransaction(
    pool,
    "db.rls.sync_transaction",
    "app.system_scope",
    "market_sync",
    fn
  );
}

export function drizzleFromClient(client: QueryClientLike): TenantDb {
  return drizzle(client as unknown as PoolClient, { schema });
}
