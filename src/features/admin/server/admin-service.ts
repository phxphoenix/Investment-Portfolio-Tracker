import { and, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { withAdminTransaction } from "@/db/client";
import type { AdminScope, QueryClientLike, TenantDb } from "@/db/rls";
import {
  adminAuditLogs,
  fxRates,
  instruments,
  inviteCodes,
  marketQuotes,
  syncJobs,
  users,
} from "@/db/schema";
import {
  type AdminAuditLogDto,
  type AdminAuditLogPageDto,
  type AdminAuditLogQuery,
  type AdminDataHealthDto,
  type AdminInstrumentCreateInput,
  type AdminInstrumentDto,
  type AdminInstrumentListQuery,
  type AdminInstrumentUpdateInput,
  type AdminInviteCreatedDto,
  type AdminInviteCreateInput,
  type AdminInviteDto,
  type AdminManualSyncInput,
  type AdminUserDto,
  type AdminUserListQuery,
  type AdminUserUpdateInput,
  type ProviderHealthDto,
  type SyncJobDto,
} from "@/features/admin/contracts";
import {
  generateSecureInviteCode,
  writeAdminAuditLog,
} from "@/features/admin/server/audit";
import type { SyncRunSummary } from "@/features/market-data/contracts";
import {
  type MarketSyncDependencies,
  runMarketSync,
} from "@/features/market-data/sync-service";
import { ApiError } from "@/lib/api-error";
import { isFeatureEnabled } from "@/lib/env";

export type AdminTransactionRunner = <T>(
  scope: AdminScope,
  fn: (db: TenantDb, client: QueryClientLike) => Promise<T>
) => Promise<T>;

const STALE_QUOTE_THRESHOLD_MS = 24 * 60 * 60 * 1000;

function mapInstrumentRow(
  row: typeof instruments.$inferSelect
): AdminInstrumentDto {
  return {
    id: row.id,
    isin: row.isin,
    ticker: row.ticker,
    mic: row.mic,
    name: row.name,
    assetClass: row.assetClass,
    listingCountry: row.listingCountry,
    exposureRegion: row.exposureRegion,
    currency: row.currency,
    providerSymbolMap: row.providerSymbolMap ?? {},
    isActive: row.isActive,
    verified: row.verified,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapInviteRow(
  row: typeof inviteCodes.$inferSelect,
  now: Date = new Date()
): AdminInviteDto {
  let status: AdminInviteDto["status"] = "ACTIVE";
  if (row.revokedAt !== null) {
    status = "REVOKED";
  } else if (row.usedCount >= row.maxUses) {
    status = "EXHAUSTED";
  } else if (row.expiresAt !== null && row.expiresAt.getTime() <= now.getTime()) {
    status = "EXPIRED";
  }

  return {
    id: row.id,
    codePrefix: row.codePrefix,
    maxUses: row.maxUses,
    usedCount: row.usedCount,
    status,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
    consumedAt: row.consumedAt ? row.consumedAt.toISOString() : null,
    note: row.note,
    createdAt: row.createdAt.toISOString(),
  };
}

function extractFailedTickers(
  detailsJson: Record<string, unknown> | null | undefined
): SyncJobDto["failedTickers"] {
  if (!detailsJson || !Array.isArray(detailsJson.failedTickers)) {
    return [];
  }
  return detailsJson.failedTickers
    .filter(
      (item): item is Record<string, unknown> =>
        typeof item === "object" && item !== null
    )
    .map((item) => ({
      instrumentId: String(item.instrumentId ?? ""),
      symbol: String(item.symbol ?? ""),
      reason: String(item.reason ?? "Unknown error"),
    }));
}

function mapSyncJobRow(row: typeof syncJobs.$inferSelect): SyncJobDto {
  return {
    id: row.id,
    jobType: row.jobType,
    provider: row.provider,
    status: row.status,
    fetchedCount: row.fetchedCount,
    failedCount: row.failedCount,
    errorSummary: row.errorSummary,
    failedTickers: extractFailedTickers(row.detailsJson),
    triggeredBy: row.triggeredBy,
    startedAt: row.startedAt.toISOString(),
    finishedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
  };
}

// ---------------------------------------------------------------------------
// 1. Global Instrument Dictionary Governance (`admin_catalog`)
// ---------------------------------------------------------------------------

export async function listAdminInstruments(
  query: AdminInstrumentListQuery,
  runner: AdminTransactionRunner = withAdminTransaction
): Promise<AdminInstrumentDto[]> {
  return runner("admin_catalog", async (db) => {
    const conditions = [];
    if (!query.includeInactive) {
      conditions.push(eq(instruments.isActive, true));
    }
    if (query.assetClass) {
      conditions.push(eq(instruments.assetClass, query.assetClass));
    }
    if (query.mic) {
      conditions.push(eq(instruments.mic, query.mic));
    }
    if (query.q && query.q.length > 0) {
      const pattern = `%${query.q}%`;
      conditions.push(
        or(
          ilike(instruments.ticker, pattern),
          ilike(instruments.name, pattern),
          ilike(instruments.isin, pattern)
        )
      );
    }

    const rows = await db
      .select()
      .from(instruments)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(instruments.ticker, instruments.mic)
      .limit(query.limit);

    return rows.map(mapInstrumentRow);
  });
}

export async function createAdminInstrument(
  adminUserId: string,
  input: AdminInstrumentCreateInput,
  correlationId?: string | null,
  runner: AdminTransactionRunner = withAdminTransaction
): Promise<AdminInstrumentDto> {
  return runner("admin_catalog", async (db) => {
    const [inserted] = await db
      .insert(instruments)
      .values({
        ticker: input.ticker,
        mic: input.mic,
        isin: input.isin ?? null,
        name: input.name,
        assetClass: input.assetClass,
        listingCountry: input.listingCountry,
        exposureRegion: input.exposureRegion,
        currency: input.currency,
        providerSymbolMap: input.providerSymbolMap,
        isActive: input.isActive,
        verified: input.verified,
      })
      .returning();

    if (!inserted) {
      throw new ApiError({
        status: 500,
        code: "INSTRUMENT_CREATE_FAILED",
        title: "Instrument Creation Failed",
        detail: "Failed to persist global instrument.",
      });
    }

    await writeAdminAuditLog(db, {
      adminUserId,
      action: "INSTRUMENT_CREATED",
      targetType: "instrument",
      targetId: inserted.id,
      metadata: {
        ticker: inserted.ticker,
        mic: inserted.mic,
        isin: inserted.isin,
        assetClass: inserted.assetClass,
      },
      correlationId,
    });

    return mapInstrumentRow(inserted);
  });
}

export async function updateAdminInstrument(
  adminUserId: string,
  instrumentId: string,
  input: AdminInstrumentUpdateInput,
  correlationId?: string | null,
  runner: AdminTransactionRunner = withAdminTransaction
): Promise<AdminInstrumentDto> {
  return runner("admin_catalog", async (db) => {
    const updatePayload: Partial<typeof instruments.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (input.ticker !== undefined) updatePayload.ticker = input.ticker;
    if (input.mic !== undefined) updatePayload.mic = input.mic;
    if (input.isin !== undefined) updatePayload.isin = input.isin;
    if (input.name !== undefined) updatePayload.name = input.name;
    if (input.assetClass !== undefined) updatePayload.assetClass = input.assetClass;
    if (input.listingCountry !== undefined) {
      updatePayload.listingCountry = input.listingCountry;
    }
    if (input.exposureRegion !== undefined) {
      updatePayload.exposureRegion = input.exposureRegion;
    }
    if (input.currency !== undefined) updatePayload.currency = input.currency;
    if (input.providerSymbolMap !== undefined) {
      updatePayload.providerSymbolMap = input.providerSymbolMap;
    }
    if (input.isActive !== undefined) updatePayload.isActive = input.isActive;
    if (input.verified !== undefined) updatePayload.verified = input.verified;

    const [updated] = await db
      .update(instruments)
      .set(updatePayload)
      .where(eq(instruments.id, instrumentId))
      .returning();

    if (!updated) {
      throw new ApiError({
        status: 404,
        code: "INSTRUMENT_NOT_FOUND",
        title: "Instrument Not Found",
        detail: "No global instrument exists with the specified identifier.",
      });
    }

    await writeAdminAuditLog(db, {
      adminUserId,
      action:
        input.isActive === false ? "INSTRUMENT_DELISTED" : "INSTRUMENT_UPDATED",
      targetType: "instrument",
      targetId: updated.id,
      metadata: {
        ticker: updated.ticker,
        mic: updated.mic,
        changedFields: Object.keys(input),
      },
      correlationId,
    });

    return mapInstrumentRow(updated);
  });
}

export async function deleteAdminInstrument(
  adminUserId: string,
  instrumentId: string,
  correlationId?: string | null,
  runner: AdminTransactionRunner = withAdminTransaction
): Promise<{ id: string; ticker: string; mic: string }> {
  return runner("admin_catalog", async (db) => {
    const [deleted] = await db
      .delete(instruments)
      .where(eq(instruments.id, instrumentId))
      .returning({
        id: instruments.id,
        ticker: instruments.ticker,
        mic: instruments.mic,
      });

    if (!deleted) {
      throw new ApiError({
        status: 404,
        code: "INSTRUMENT_NOT_FOUND",
        title: "Instrument Not Found",
        detail: "No global instrument exists with the specified identifier.",
      });
    }

    await writeAdminAuditLog(db, {
      adminUserId,
      action: "INSTRUMENT_DELETED",
      targetType: "instrument",
      targetId: deleted.id,
      metadata: {
        ticker: deleted.ticker,
        mic: deleted.mic,
      },
      correlationId,
    });

    return deleted;
  });
}

// ---------------------------------------------------------------------------
// 2. Market Data Health & Manual Sync Trigger (`admin_catalog`)
// ---------------------------------------------------------------------------

export async function getDataHealthSummary(
  runner: AdminTransactionRunner = withAdminTransaction,
  now: Date = new Date()
): Promise<AdminDataHealthDto> {
  return runner("admin_catalog", async (db, client) => {
    // Non-PII SECURITY DEFINER function returning ONLY distinct active instrument UUIDs
    const activeRes = await client.query<{ instrument_id: string }>(
      `SELECT instrument_id FROM public.get_distinct_active_instrument_ids()`
    );
    const activeIds = Array.from(
      new Set(activeRes.rows.map((r) => r.instrument_id))
    );

    const [catalogCountRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(instruments);
    const totalCatalogInstruments = Number(catalogCountRow?.count ?? 0);

    let freshQuotesCount = 0;
    const staleTickers: AdminDataHealthDto["staleTickers"] = [];
    const staleCutoffMs = now.getTime() - STALE_QUOTE_THRESHOLD_MS;

    if (activeIds.length > 0) {
      const activeInstrRows = await db
        .select({
          id: instruments.id,
          ticker: instruments.ticker,
          mic: instruments.mic,
          isActive: instruments.isActive,
        })
        .from(instruments)
        .where(inArray(instruments.id, activeIds));

      const quoteRows = await db
        .select({
          instrumentId: marketQuotes.instrumentId,
          asOf: marketQuotes.asOf,
        })
        .from(marketQuotes)
        .where(inArray(marketQuotes.instrumentId, activeIds));

      const quoteByInstrument = new Map(
        quoteRows.map((q) => [q.instrumentId, q.asOf])
      );

      for (const inst of activeInstrRows) {
        if (!inst.isActive) continue;
        const asOf = quoteByInstrument.get(inst.id) ?? null;
        if (asOf && asOf.getTime() >= staleCutoffMs) {
          freshQuotesCount += 1;
        } else {
          staleTickers.push({
            instrumentId: inst.id,
            ticker: inst.ticker,
            mic: inst.mic,
            lastAsOf: asOf ? asOf.toISOString() : null,
          });
        }
      }
    }

    const [latestFx] = await db
      .select({ asOf: fxRates.asOf })
      .from(fxRates)
      .orderBy(desc(fxRates.asOf))
      .limit(1);

    const recentJobRows = await db
      .select()
      .from(syncJobs)
      .orderBy(desc(syncJobs.startedAt))
      .limit(20);

    const recentJobs = recentJobRows.map(mapSyncJobRow);

    const jobTypes: Array<ProviderHealthDto["jobType"]> = [
      "FULL",
      "EQUITIES_ETF",
      "CRYPTO",
      "FX",
    ];
    const defaultProviders: Record<ProviderHealthDto["jobType"], string> = {
      FULL: "yahoo_finance,crypto_composite,nbp_table_a",
      EQUITIES_ETF: "yahoo_finance",
      CRYPTO: "crypto_composite",
      FX: "nbp_table_a",
    };

    const providers: ProviderHealthDto[] = jobTypes.map((jt) => {
      const latest = recentJobs.find((j) => j.jobType === jt);
      return {
        provider: latest?.provider ?? defaultProviders[jt],
        jobType: jt,
        lastStatus: latest?.status ?? "NEVER_RUN",
        lastRunAt: latest?.finishedAt ?? latest?.startedAt ?? null,
        fetchedCount: latest?.fetchedCount ?? 0,
        failedCount: latest?.failedCount ?? 0,
      };
    });

    return {
      activeDistinctTickers: activeIds.length,
      totalCatalogInstruments,
      freshQuotesCount,
      staleQuotesCount: staleTickers.length,
      staleTickers,
      latestFxAsOf: latestFx?.asOf ? latestFx.asOf.toISOString() : null,
      providers,
      recentJobs,
    };
  });
}

export async function triggerManualMarketSync(
  adminUserId: string,
  input: AdminManualSyncInput,
  correlationId?: string | null,
  deps?: {
    syncDeps?: MarketSyncDependencies;
    runner?: AdminTransactionRunner;
    runSyncFn?: typeof runMarketSync;
  }
): Promise<SyncRunSummary> {
  if (!isFeatureEnabled("MARKET_SYNC_ENABLED")) {
    throw new ApiError({
      status: 503,
      code: "MARKET_SYNC_DISABLED",
      title: "Market Sync Disabled",
      detail: "Market data synchronization is temporarily disabled.",
    });
  }

  const runSync = deps?.runSyncFn ?? runMarketSync;
  const runner = deps?.runner ?? withAdminTransaction;

  const summary = await runSync(
    { jobType: input.jobType, triggeredBy: "admin" },
    deps?.syncDeps
  );

  await runner("admin_catalog", async (db) => {
    await writeAdminAuditLog(db, {
      adminUserId,
      action: "MARKET_SYNC_TRIGGERED",
      targetType: "sync_job",
      targetId: summary.jobId,
      metadata: {
        jobType: summary.jobType,
        status: summary.status,
        activeInstrumentCount: summary.activeInstrumentCount,
        fetchedQuotesCount: summary.fetchedQuotesCount,
        failedQuotesCount: summary.failedQuotesCount,
        fetchedFxCount: summary.fetchedFxCount,
        failedFxCount: summary.failedFxCount,
      },
      correlationId,
    });
  });

  return summary;
}

// ---------------------------------------------------------------------------
// 3. User Access Directory & Invite Governance (`admin_directory`)
// ---------------------------------------------------------------------------

export async function listAdminUsers(
  query: AdminUserListQuery,
  runner: AdminTransactionRunner = withAdminTransaction
): Promise<AdminUserDto[]> {
  return runner("admin_directory", async (db) => {
    const conditions = [];
    if (query.status) {
      conditions.push(eq(users.status, query.status));
    }
    if (query.tier) {
      conditions.push(eq(users.tier, query.tier));
    }
    if (query.q && query.q.length > 0) {
      const pattern = `%${query.q}%`;
      conditions.push(or(ilike(users.email, pattern), ilike(users.name, pattern)));
    }

    // Explicitly project ONLY governance metadata columns — zero portfolio joins
    const rows = await db
      .select({
        id: users.id,
        email: users.email,
        name: users.name,
        role: users.role,
        status: users.status,
        tier: users.tier,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(users.createdAt));

    return rows.map((row) => ({
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role,
      status: row.status,
      tier: row.tier,
      planTier: row.tier,
      createdAt: row.createdAt.toISOString(),
    }));
  });
}

export async function updateAdminUser(
  adminUserId: string,
  targetUserId: string,
  input: AdminUserUpdateInput,
  correlationId?: string | null,
  runner: AdminTransactionRunner = withAdminTransaction
): Promise<AdminUserDto> {
  // Security guardrail: prevent admin self-suspension or self-demotion
  if (adminUserId === targetUserId) {
    if (input.status === "SUSPENDED") {
      throw new ApiError({
        status: 400,
        code: "SELF_MODIFICATION_FORBIDDEN",
        title: "Self-Suspension Not Allowed",
        detail: "Administrators cannot suspend their own account.",
      });
    }
    if (input.role === "USER") {
      throw new ApiError({
        status: 400,
        code: "SELF_MODIFICATION_FORBIDDEN",
        title: "Self-Demotion Not Allowed",
        detail: "Administrators cannot demote their own role.",
      });
    }
  }

  return runner("admin_directory", async (db) => {
    const updatePayload: Partial<typeof users.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (input.status !== undefined) updatePayload.status = input.status;
    if (input.tier !== undefined) updatePayload.tier = input.tier;
    if (input.role !== undefined) updatePayload.role = input.role;

    const [updated] = await db
      .update(users)
      .set(updatePayload)
      .where(eq(users.id, targetUserId))
      .returning({
        id: users.id,
        email: users.email,
        name: users.name,
        role: users.role,
        status: users.status,
        tier: users.tier,
        createdAt: users.createdAt,
      });

    if (!updated) {
      throw new ApiError({
        status: 404,
        code: "USER_NOT_FOUND",
        title: "User Not Found",
        detail: "No user account exists with the specified identifier.",
      });
    }

    let revokedSessionsCount = 0;
    if (input.status === "SUSPENDED") {
      const revokeRes = await db.execute<{ revoked_count: number }>(
        sql`SELECT public.revoke_user_sessions(${targetUserId}::uuid) AS revoked_count`
      );
      const firstRow = revokeRes.rows[0] as { revoked_count?: number } | undefined;
      revokedSessionsCount = Number(firstRow?.revoked_count ?? 0);
    }

    const action =
      input.status === "SUSPENDED"
        ? "USER_SUSPENDED"
        : input.status === "ACTIVE"
          ? "USER_ACTIVATED"
          : "USER_GOVERNANCE_UPDATED";

    await writeAdminAuditLog(db, {
      adminUserId,
      action,
      targetType: "user",
      targetId: updated.id,
      metadata: {
        status: updated.status,
        tier: updated.tier,
        role: updated.role,
        ...(input.status === "SUSPENDED" ? { revokedSessionsCount } : {}),
      },
      correlationId,
    });

    return {
      id: updated.id,
      email: updated.email,
      name: updated.name,
      role: updated.role,
      status: updated.status,
      tier: updated.tier,
      planTier: updated.tier,
      createdAt: updated.createdAt.toISOString(),
    };
  });
}

export async function listAdminInvites(
  runner: AdminTransactionRunner = withAdminTransaction
): Promise<AdminInviteDto[]> {
  return runner("admin_directory", async (db) => {
    const rows = await db
      .select()
      .from(inviteCodes)
      .orderBy(desc(inviteCodes.createdAt))
      .limit(100);
    const now = new Date();
    return rows.map((row) => mapInviteRow(row, now));
  });
}

export async function createAdminInvite(
  adminUserId: string,
  input: AdminInviteCreateInput,
  correlationId?: string | null,
  runner: AdminTransactionRunner = withAdminTransaction
): Promise<AdminInviteCreatedDto> {
  const generated = generateSecureInviteCode();

  let expiresAt: Date | null = null;
  if (input.expiresAt) {
    expiresAt = new Date(input.expiresAt);
  } else if (input.expiresInDays !== undefined) {
    expiresAt = new Date(
      Date.now() + input.expiresInDays * 24 * 60 * 60 * 1000
    );
  }

  return runner("admin_directory", async (db) => {
    const [inserted] = await db
      .insert(inviteCodes)
      .values({
        codeHash: generated.codeHash,
        codePrefix: generated.codePrefix,
        createdByAdminId: adminUserId,
        maxUses: input.maxUses,
        expiresAt,
        note: input.note ?? null,
      })
      .returning();

    if (!inserted) {
      throw new ApiError({
        status: 500,
        code: "INVITE_CREATE_FAILED",
        title: "Invite Creation Failed",
        detail: "Failed to generate invite code.",
      });
    }

    await writeAdminAuditLog(db, {
      adminUserId,
      action: "INVITE_CREATED",
      targetType: "invite_code",
      targetId: inserted.id,
      metadata: {
        codePrefix: inserted.codePrefix,
        maxUses: inserted.maxUses,
        expiresAt: inserted.expiresAt ? inserted.expiresAt.toISOString() : null,
      },
      correlationId,
    });

    return {
      invite: mapInviteRow(inserted),
      plaintextCode: generated.plaintextCode,
    };
  });
}

export async function revokeAdminInvite(
  adminUserId: string,
  inviteId: string,
  correlationId?: string | null,
  runner: AdminTransactionRunner = withAdminTransaction
): Promise<AdminInviteDto> {
  return runner("admin_directory", async (db) => {
    const [existing] = await db
      .select()
      .from(inviteCodes)
      .where(eq(inviteCodes.id, inviteId))
      .limit(1);

    if (!existing) {
      throw new ApiError({
        status: 404,
        code: "INVITE_NOT_FOUND",
        title: "Invite Not Found",
        detail: "No invite code exists with the specified identifier.",
      });
    }

    if (existing.revokedAt !== null) {
      return mapInviteRow(existing);
    }

    const [updated] = await db
      .update(inviteCodes)
      .set({ revokedAt: new Date() })
      .where(eq(inviteCodes.id, inviteId))
      .returning();

    if (!updated) {
      throw new ApiError({
        status: 404,
        code: "INVITE_NOT_FOUND",
        title: "Invite Not Found",
        detail: "Failed to revoke invite code.",
      });
    }

    await writeAdminAuditLog(db, {
      adminUserId,
      action: "INVITE_REVOKED",
      targetType: "invite_code",
      targetId: updated.id,
      metadata: {
        codePrefix: updated.codePrefix,
        usedCount: updated.usedCount,
        maxUses: updated.maxUses,
      },
      correlationId,
    });

    return mapInviteRow(updated);
  });
}

// ---------------------------------------------------------------------------
// 4. Immutable Admin Audit Log Viewer (`admin_directory`)
// ---------------------------------------------------------------------------

export async function listAdminAuditLogs(
  query: AdminAuditLogQuery,
  runner: AdminTransactionRunner = withAdminTransaction
): Promise<AdminAuditLogPageDto> {
  return runner("admin_directory", async (db) => {
    const conditions = [];
    if (query.action) {
      conditions.push(eq(adminAuditLogs.action, query.action));
    }
    if (query.targetType) {
      conditions.push(eq(adminAuditLogs.targetType, query.targetType));
    }
    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const [countRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(adminAuditLogs)
      .where(whereClause);
    const total = Number(countRow?.count ?? 0);

    const rows = await db
      .select({
        id: adminAuditLogs.id,
        adminUserId: adminAuditLogs.adminUserId,
        adminEmail: users.email,
        action: adminAuditLogs.action,
        targetType: adminAuditLogs.targetType,
        targetId: adminAuditLogs.targetId,
        metadata: adminAuditLogs.metadata,
        correlationId: adminAuditLogs.correlationId,
        createdAt: adminAuditLogs.createdAt,
      })
      .from(adminAuditLogs)
      .leftJoin(users, eq(adminAuditLogs.adminUserId, users.id))
      .where(whereClause)
      .orderBy(desc(adminAuditLogs.createdAt), desc(adminAuditLogs.id))
      .limit(query.limit)
      .offset(query.offset);

    const items: AdminAuditLogDto[] = rows.map((row) => ({
      id: row.id,
      adminUserId: row.adminUserId,
      adminEmail: row.adminEmail ?? null,
      action: row.action,
      targetType: row.targetType,
      targetId: row.targetId,
      metadata: row.metadata ?? {},
      correlationId: row.correlationId,
      createdAt: row.createdAt.toISOString(),
    }));

    return {
      items,
      total,
      limit: query.limit,
      offset: query.offset,
      hasMore: query.offset + items.length < total,
    };
  });
}
