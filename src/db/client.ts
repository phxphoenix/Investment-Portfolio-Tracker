import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import {
  type AdminScope,
  drizzleFromClient,
  executeWithAdminContext,
  executeWithAuthContext,
  executeWithSyncContext,
  executeWithTenantContext,
  type QueryClientLike,
  type TenantDb,
} from "@/db/rls";
import * as schema from "@/db/schema";

declare global {
  var __portfolioRuntimePool: Pool | undefined;
}

function createPool(connectionString: string, max = 10): Pool {
  return new Pool({
    connectionString,
    max,
    idleTimeoutMillis: 15_000,
    connectionTimeoutMillis: 5_000,
  });
}

export function getRuntimePool(): Pool {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error("DATABASE_URL is not configured");
  }
  if (!globalThis.__portfolioRuntimePool) {
    globalThis.__portfolioRuntimePool = createPool(url, 10);
  }
  return globalThis.__portfolioRuntimePool;
}

export function createMigratorPool(): Pool {
  const url =
    process.env.DIRECT_DATABASE_URL ??
    process.env.DATABASE_URL_UNPOOLED ??
    process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      "DIRECT_DATABASE_URL, DATABASE_URL_UNPOOLED, or DATABASE_URL must be configured"
    );
  }
  return createPool(url, 2);
}

/**
 * Execute tenant-scoped Drizzle queries inside a transaction with
 * `set_config('app.user_id', userId, true)` (`SET LOCAL`).
 * Never sets `app.system_scope`.
 */
export async function withTenantTransaction<T>(
  userId: string,
  fn: (db: TenantDb, client: QueryClientLike) => Promise<T>
): Promise<T> {
  const pool = getRuntimePool();
  return executeWithTenantContext(pool, userId, async (client) => {
    const tx = drizzleFromClient(client);
    return fn(tx, client);
  });
}

/**
 * Execute identity/authentication queries inside a transaction with
 * `set_config('app.system_scope', 'auth', true)`.
 */
export async function withAuthTransaction<T>(
  fn: (db: TenantDb, client: QueryClientLike) => Promise<T>
): Promise<T> {
  const pool = getRuntimePool();
  return executeWithAuthContext(pool, async (client) => {
    const tx = drizzleFromClient(client);
    return fn(tx, client);
  });
}

/**
 * Execute Privacy-by-Design Admin governance queries (`admin_catalog` or `admin_directory`).
 * Never sets `app.user_id` — tenant portfolio tables remain inaccessible via RLS.
 */
export async function withAdminTransaction<T>(
  scope: AdminScope,
  fn: (db: TenantDb, client: QueryClientLike) => Promise<T>
): Promise<T> {
  const pool = getRuntimePool();
  return executeWithAdminContext(pool, scope, async (client) => {
    const tx = drizzleFromClient(client);
    return fn(tx, client);
  });
}

/**
 * Execute centralized market-data / FX sync writes (`market_sync` scope).
 */
export async function withSyncTransaction<T>(
  fn: (db: TenantDb, client: QueryClientLike) => Promise<T>
): Promise<T> {
  const pool = getRuntimePool();
  return executeWithSyncContext(pool, async (client) => {
    const tx = drizzleFromClient(client);
    return fn(tx, client);
  });
}

export function createDirectDrizzle(pool: Pool) {
  return drizzle(pool, { schema });
}
