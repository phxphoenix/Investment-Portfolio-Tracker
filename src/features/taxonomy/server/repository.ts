import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { TenantDb } from "@/db/rls";
import {
  instruments,
  instrumentTags,
  userInstrumentOverrides,
  userTags,
} from "@/db/schema";
import type {
  CreateTagInput,
  EffectiveInstrumentDto,
  InstrumentQuery,
  TagDto,
  TagSummaryDto,
  UpdateTagInput,
  UpsertOverrideInput,
} from "@/features/taxonomy/contracts";
import {
  hasActiveOverride,
  mergeEffectiveInstrument,
} from "@/features/taxonomy/server/resolve-taxonomy";
import { ApiError } from "@/lib/api-error";

function getPgErrorCode(err: unknown): string | null {
  if (typeof err !== "object" || err === null) return null;
  if ("code" in err && typeof (err as { code?: unknown }).code === "string") {
    return (err as { code: string }).code;
  }
  if ("cause" in err) {
    return getPgErrorCode((err as { cause?: unknown }).cause);
  }
  return null;
}

async function loadTagsByInstrumentMap(
  db: TenantDb,
  userId: string,
  instrumentIds?: string[]
): Promise<Map<string, TagSummaryDto[]>> {
  const map = new Map<string, TagSummaryDto[]>();
  if (instrumentIds && instrumentIds.length === 0) {
    return map;
  }

  const whereClause =
    instrumentIds && instrumentIds.length > 0
      ? and(
          eq(instrumentTags.userId, userId),
          inArray(instrumentTags.instrumentId, instrumentIds)
        )
      : eq(instrumentTags.userId, userId);

  const rows = await db
    .select({
      instrumentId: instrumentTags.instrumentId,
      tagId: userTags.id,
      name: userTags.name,
      colorToken: userTags.colorToken,
    })
    .from(instrumentTags)
    .innerJoin(
      userTags,
      and(eq(instrumentTags.tagId, userTags.id), eq(userTags.userId, userId))
    )
    .where(whereClause)
    .orderBy(asc(userTags.name));

  for (const row of rows) {
    const existing = map.get(row.instrumentId) ?? [];
    existing.push({
      id: row.tagId,
      name: row.name,
      colorToken: row.colorToken,
    });
    map.set(row.instrumentId, existing);
  }

  return map;
}

export async function listEffectiveInstruments(
  db: TenantDb,
  userId: string,
  query: InstrumentQuery
): Promise<EffectiveInstrumentDto[]> {
  const baseWhere = query.mic
    ? and(eq(instruments.isActive, true), eq(instruments.mic, query.mic))
    : eq(instruments.isActive, true);

  const [instrumentRows, overrideRows, tagMap] = await Promise.all([
    db
      .select()
      .from(instruments)
      .where(baseWhere)
      .orderBy(asc(instruments.ticker), asc(instruments.mic)),
    db
      .select()
      .from(userInstrumentOverrides)
      .where(eq(userInstrumentOverrides.userId, userId)),
    loadTagsByInstrumentMap(db, userId),
  ]);

  const overrideByInstrument = new Map(
    overrideRows.map((o) => [o.instrumentId, o])
  );

  const needle = query.q?.toLowerCase();

  const merged: EffectiveInstrumentDto[] = [];
  for (const inst of instrumentRows) {
    const override = overrideByInstrument.get(inst.id) ?? null;
    const assignedTags = tagMap.get(inst.id) ?? [];
    const dto = mergeEffectiveInstrument(inst, override, assignedTags);

    if (query.overriddenOnly && !dto.hasOverride) {
      continue;
    }
    if (query.assetClass && dto.assetClass !== query.assetClass) {
      continue;
    }
    if (query.tagId && !dto.tags.some((t) => t.id === query.tagId)) {
      continue;
    }
    if (needle) {
      const haystacks = [
        dto.ticker,
        dto.isin ?? "",
        dto.displayName,
        dto.globalDefaults.name,
        dto.exposureRegion,
        dto.globalDefaults.exposureRegion,
        dto.mic,
        dto.listingCountry,
      ];
      const matched = haystacks.some((h) => h.toLowerCase().includes(needle));
      if (!matched) {
        continue;
      }
    }

    merged.push(dto);
    if (merged.length >= query.limit) {
      break;
    }
  }

  return merged;
}

export async function getEffectiveInstrumentById(
  db: TenantDb,
  userId: string,
  instrumentId: string
): Promise<EffectiveInstrumentDto | null> {
  const [inst] = await db
    .select()
    .from(instruments)
    .where(eq(instruments.id, instrumentId))
    .limit(1);

  if (!inst) {
    return null;
  }

  const [[override], tagMap] = await Promise.all([
    db
      .select()
      .from(userInstrumentOverrides)
      .where(
        and(
          eq(userInstrumentOverrides.userId, userId),
          eq(userInstrumentOverrides.instrumentId, instrumentId)
        )
      )
      .limit(1),
    loadTagsByInstrumentMap(db, userId, [instrumentId]),
  ]);

  return mergeEffectiveInstrument(
    inst,
    override ?? null,
    tagMap.get(instrumentId) ?? []
  );
}

export async function upsertInstrumentOverride(
  db: TenantDb,
  userId: string,
  instrumentId: string,
  input: UpsertOverrideInput
): Promise<EffectiveInstrumentDto> {
  const [inst] = await db
    .select()
    .from(instruments)
    .where(eq(instruments.id, instrumentId))
    .limit(1);

  if (!inst) {
    throw new ApiError({
      status: 404,
      code: "INSTRUMENT_NOT_FOUND",
      title: "Instrument Not Found",
      detail: "The specified instrument does not exist in the global catalog.",
    });
  }

  if (!hasActiveOverride(input)) {
    await db
      .delete(userInstrumentOverrides)
      .where(
        and(
          eq(userInstrumentOverrides.userId, userId),
          eq(userInstrumentOverrides.instrumentId, instrumentId)
        )
      );

    const tagMap = await loadTagsByInstrumentMap(db, userId, [instrumentId]);
    return mergeEffectiveInstrument(inst, null, tagMap.get(instrumentId) ?? []);
  }

  const now = new Date();
  const [saved] = await db
    .insert(userInstrumentOverrides)
    .values({
      userId,
      instrumentId,
      aliasName: input.aliasName,
      overrideAssetClass: input.overrideAssetClass,
      overrideExposureRegion: input.overrideExposureRegion,
      notes: input.notes,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [
        userInstrumentOverrides.userId,
        userInstrumentOverrides.instrumentId,
      ],
      set: {
        aliasName: input.aliasName,
        overrideAssetClass: input.overrideAssetClass,
        overrideExposureRegion: input.overrideExposureRegion,
        notes: input.notes,
        updatedAt: now,
      },
    })
    .returning();

  const tagMap = await loadTagsByInstrumentMap(db, userId, [instrumentId]);
  return mergeEffectiveInstrument(
    inst,
    saved ?? null,
    tagMap.get(instrumentId) ?? []
  );
}

export async function deleteInstrumentOverride(
  db: TenantDb,
  userId: string,
  instrumentId: string
): Promise<EffectiveInstrumentDto> {
  const [inst] = await db
    .select()
    .from(instruments)
    .where(eq(instruments.id, instrumentId))
    .limit(1);

  if (!inst) {
    throw new ApiError({
      status: 404,
      code: "INSTRUMENT_NOT_FOUND",
      title: "Instrument Not Found",
      detail: "The specified instrument does not exist in the global catalog.",
    });
  }

  await db
    .delete(userInstrumentOverrides)
    .where(
      and(
        eq(userInstrumentOverrides.userId, userId),
        eq(userInstrumentOverrides.instrumentId, instrumentId)
      )
    );

  const tagMap = await loadTagsByInstrumentMap(db, userId, [instrumentId]);
  return mergeEffectiveInstrument(inst, null, tagMap.get(instrumentId) ?? []);
}

export async function listUserTags(
  db: TenantDb,
  userId: string
): Promise<TagDto[]> {
  const rows = await db
    .select({
      id: userTags.id,
      name: userTags.name,
      colorToken: userTags.colorToken,
      createdAt: userTags.createdAt,
      instrumentCount: sql<number>`count(${instrumentTags.instrumentId})::int`,
    })
    .from(userTags)
    .leftJoin(
      instrumentTags,
      and(
        eq(instrumentTags.tagId, userTags.id),
        eq(instrumentTags.userId, userId)
      )
    )
    .where(eq(userTags.userId, userId))
    .groupBy(
      userTags.id,
      userTags.name,
      userTags.colorToken,
      userTags.createdAt
    )
    .orderBy(asc(userTags.name));

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    colorToken: row.colorToken,
    instrumentCount: Number(row.instrumentCount ?? 0),
    createdAt: row.createdAt.toISOString(),
  }));
}

export async function createUserTag(
  db: TenantDb,
  userId: string,
  input: CreateTagInput
): Promise<TagDto> {
  let created: typeof userTags.$inferSelect | undefined;
  try {
    const rows = await db
      .insert(userTags)
      .values({
        userId,
        name: input.name,
        colorToken: input.colorToken,
      })
      .returning();
    created = rows[0];
  } catch (err) {
    if (getPgErrorCode(err) === "23505") {
      throw new ApiError({
        status: 409,
        code: "TAG_ALREADY_EXISTS",
        title: "Tag Already Exists",
        detail: "A custom tag with this name already exists in your account.",
      });
    }
    throw err;
  }

  if (!created) {
    throw new ApiError({
      status: 500,
      code: "TAG_CREATE_FAILED",
      title: "Tag Creation Failed",
      detail: "Could not create the custom tag.",
    });
  }

  return {
    id: created.id,
    name: created.name,
    colorToken: created.colorToken,
    instrumentCount: 0,
    createdAt: created.createdAt.toISOString(),
  };
}

export async function updateUserTag(
  db: TenantDb,
  userId: string,
  tagId: string,
  input: UpdateTagInput
): Promise<TagDto> {
  const updates: {
    name?: string;
    colorToken?: UpdateTagInput["colorToken"];
  } = {};
  if (input.name !== undefined) updates.name = input.name;
  if (input.colorToken !== undefined) updates.colorToken = input.colorToken;

  let updated: typeof userTags.$inferSelect | undefined;
  try {
    const rows = await db
      .update(userTags)
      .set(updates)
      .where(and(eq(userTags.id, tagId), eq(userTags.userId, userId)))
      .returning();
    updated = rows[0];
  } catch (err) {
    if (getPgErrorCode(err) === "23505") {
      throw new ApiError({
        status: 409,
        code: "TAG_ALREADY_EXISTS",
        title: "Tag Already Exists",
        detail: "Another custom tag with this name already exists.",
      });
    }
    throw err;
  }

  if (!updated) {
    throw new ApiError({
      status: 404,
      code: "TAG_NOT_FOUND",
      title: "Tag Not Found",
      detail: "The specified tag does not exist in your tenant.",
    });
  }

  const [countRow] = await db
    .select({
      count: sql<number>`count(*)::int`,
    })
    .from(instrumentTags)
    .where(
      and(eq(instrumentTags.tagId, tagId), eq(instrumentTags.userId, userId))
    );

  return {
    id: updated.id,
    name: updated.name,
    colorToken: updated.colorToken,
    instrumentCount: Number(countRow?.count ?? 0),
    createdAt: updated.createdAt.toISOString(),
  };
}

export async function deleteUserTag(
  db: TenantDb,
  userId: string,
  tagId: string
): Promise<{ deleted: true; id: string }> {
  const [deleted] = await db
    .delete(userTags)
    .where(and(eq(userTags.id, tagId), eq(userTags.userId, userId)))
    .returning({ id: userTags.id });

  if (!deleted) {
    throw new ApiError({
      status: 404,
      code: "TAG_NOT_FOUND",
      title: "Tag Not Found",
      detail: "The specified tag does not exist in your tenant.",
    });
  }

  return { deleted: true, id: deleted.id };
}

export async function setInstrumentTags(
  db: TenantDb,
  userId: string,
  instrumentId: string,
  tagIds: string[]
): Promise<EffectiveInstrumentDto> {
  const [inst] = await db
    .select()
    .from(instruments)
    .where(eq(instruments.id, instrumentId))
    .limit(1);

  if (!inst) {
    throw new ApiError({
      status: 404,
      code: "INSTRUMENT_NOT_FOUND",
      title: "Instrument Not Found",
      detail: "The specified instrument does not exist in the global catalog.",
    });
  }

  const uniqueTagIds = Array.from(new Set(tagIds));

  if (uniqueTagIds.length > 0) {
    const ownedTags = await db
      .select({ id: userTags.id })
      .from(userTags)
      .where(
        and(eq(userTags.userId, userId), inArray(userTags.id, uniqueTagIds))
      );

    if (ownedTags.length !== uniqueTagIds.length) {
      throw new ApiError({
        status: 404,
        code: "TAG_NOT_FOUND",
        title: "Cross-Tenant Tag Rejected",
        detail:
          "The specified tag ID does not belong to your tenant context (PostgreSQL RLS enforced).",
      });
    }
  }

  await db
    .delete(instrumentTags)
    .where(
      and(
        eq(instrumentTags.userId, userId),
        eq(instrumentTags.instrumentId, instrumentId)
      )
    );

  if (uniqueTagIds.length > 0) {
    await db.insert(instrumentTags).values(
      uniqueTagIds.map((tagId) => ({
        userId,
        instrumentId,
        tagId,
      }))
    );
  }

  const updated = await getEffectiveInstrumentById(db, userId, instrumentId);
  if (!updated) {
    throw new ApiError({
      status: 404,
      code: "INSTRUMENT_NOT_FOUND",
      title: "Instrument Not Found",
      detail: "The specified instrument does not exist in the global catalog.",
    });
  }
  return updated;
}
