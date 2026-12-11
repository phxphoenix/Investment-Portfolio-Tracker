import type { InstrumentRow, UserInstrumentOverrideRow } from "@/db/schema";
import type {
  EffectiveInstrumentDto,
  InstrumentOverrideDto,
  TagSummaryDto,
} from "@/features/taxonomy/contracts";

export function normalizeNullableText(
  value: string | null | undefined
): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

export function hasActiveOverride(
  override: {
    aliasName?: string | null;
    overrideAssetClass?: string | null;
    overrideExposureRegion?: string | null;
    notes?: string | null;
  } | null
): boolean {
  if (!override) return false;
  return Boolean(
    normalizeNullableText(override.aliasName) ||
      override.overrideAssetClass ||
      normalizeNullableText(override.overrideExposureRegion) ||
      normalizeNullableText(override.notes)
  );
}

export function mergeEffectiveInstrument(
  instrument: InstrumentRow,
  override: UserInstrumentOverrideRow | null,
  assignedTags: TagSummaryDto[]
): EffectiveInstrumentDto {
  const activeOverride = hasActiveOverride(override) ? override : null;

  const overrideDto: InstrumentOverrideDto | null = activeOverride
    ? {
        aliasName: normalizeNullableText(activeOverride.aliasName),
        overrideAssetClass: activeOverride.overrideAssetClass ?? null,
        overrideExposureRegion: normalizeNullableText(
          activeOverride.overrideExposureRegion
        ),
        notes: normalizeNullableText(activeOverride.notes),
        updatedAt: activeOverride.updatedAt.toISOString(),
      }
    : null;

  const displayName = overrideDto?.aliasName ?? instrument.name;
  const assetClass = overrideDto?.overrideAssetClass ?? instrument.assetClass;
  const exposureRegion =
    overrideDto?.overrideExposureRegion ?? instrument.exposureRegion;

  return {
    id: instrument.id,
    isin: instrument.isin,
    ticker: instrument.ticker,
    mic: instrument.mic,
    currency: instrument.currency,
    listingCountry: instrument.listingCountry,
    isActive: instrument.isActive,
    verified: instrument.verified,
    displayName,
    assetClass,
    exposureRegion,
    hasOverride: overrideDto !== null,
    globalDefaults: {
      name: instrument.name,
      assetClass: instrument.assetClass,
      exposureRegion: instrument.exposureRegion,
      listingCountry: instrument.listingCountry,
      mic: instrument.mic,
      currency: instrument.currency,
    },
    override: overrideDto,
    tags: assignedTags,
  };
}
