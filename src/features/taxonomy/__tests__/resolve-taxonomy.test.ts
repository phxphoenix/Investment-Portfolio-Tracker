import { describe, expect, it } from "vitest";
import type { InstrumentRow, UserInstrumentOverrideRow } from "@/db/schema";
import {
  CreateTagSchema,
  InstrumentQuerySchema,
  SetInstrumentTagsSchema,
  UpdateTagSchema,
  UpsertOverrideSchema,
} from "@/features/taxonomy/contracts";
import {
  hasActiveOverride,
  mergeEffectiveInstrument,
} from "@/features/taxonomy/server/resolve-taxonomy";

const BASE_INSTRUMENT: InstrumentRow = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  isin: "IE00BK5BQT80",
  ticker: "VWCE.DE",
  mic: "XETR",
  name: "Vanguard FTSE All-World UCITS ETF",
  assetClass: "ETF",
  listingCountry: "DE",
  exposureRegion: "Global",
  currency: "EUR",
  providerSymbolMap: { yahoo: "VWCE.DE" },
  isActive: true,
  verified: true,
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  updatedAt: new Date("2026-01-01T00:00:00.000Z"),
};

const BASE_OVERRIDE: UserInstrumentOverrideRow = {
  id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  userId: "11111111-1111-4111-8111-111111111111",
  instrumentId: BASE_INSTRUMENT.id,
  aliasName: "Vanguard All-World Core",
  overrideAssetClass: "STOCK",
  overrideExposureRegion: "Developed Markets",
  notes: "Core retirement holding",
  createdAt: new Date("2026-06-01T00:00:00.000Z"),
  updatedAt: new Date("2026-06-15T12:00:00.000Z"),
};

describe("mergeEffectiveInstrument & hasActiveOverride", () => {
  it("returns global defaults when no user override exists", () => {
    const merged = mergeEffectiveInstrument(BASE_INSTRUMENT, null, []);

    expect(merged.displayName).toBe("Vanguard FTSE All-World UCITS ETF");
    expect(merged.assetClass).toBe("ETF");
    expect(merged.exposureRegion).toBe("Global");
    expect(merged.hasOverride).toBe(false);
    expect(merged.override).toBeNull();
    expect(merged.globalDefaults).toEqual({
      name: "Vanguard FTSE All-World UCITS ETF",
      assetClass: "ETF",
      exposureRegion: "Global",
      listingCountry: "DE",
      mic: "XETR",
      currency: "EUR",
    });
    expect(merged.tags).toEqual([]);
  });

  it("applies non-null user overrides while preserving globalDefaults", () => {
    const merged = mergeEffectiveInstrument(BASE_INSTRUMENT, BASE_OVERRIDE, [
      {
        id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        name: "retirement",
        colorToken: "viz-1",
      },
    ]);

    expect(merged.displayName).toBe("Vanguard All-World Core");
    expect(merged.assetClass).toBe("STOCK");
    expect(merged.exposureRegion).toBe("Developed Markets");
    expect(merged.hasOverride).toBe(true);
    expect(merged.override).toEqual({
      aliasName: "Vanguard All-World Core",
      overrideAssetClass: "STOCK",
      overrideExposureRegion: "Developed Markets",
      notes: "Core retirement holding",
      updatedAt: "2026-06-15T12:00:00.000Z",
    });
    // Global defaults remain intact
    expect(merged.globalDefaults.name).toBe(
      "Vanguard FTSE All-World UCITS ETF"
    );
    expect(merged.globalDefaults.assetClass).toBe("ETF");
    expect(merged.globalDefaults.exposureRegion).toBe("Global");
    expect(merged.tags).toHaveLength(1);
    expect(merged.tags[0]?.name).toBe("retirement");
  });

  it("falls back per-field when override is partial", () => {
    const partialOverride: UserInstrumentOverrideRow = {
      ...BASE_OVERRIDE,
      aliasName: null,
      overrideAssetClass: null,
      overrideExposureRegion: "Developed Markets",
      notes: null,
    };

    const merged = mergeEffectiveInstrument(
      BASE_INSTRUMENT,
      partialOverride,
      []
    );

    expect(merged.displayName).toBe("Vanguard FTSE All-World UCITS ETF");
    expect(merged.assetClass).toBe("ETF");
    expect(merged.exposureRegion).toBe("Developed Markets");
    expect(merged.hasOverride).toBe(true);
  });

  it("treats all-null override payload as no active override", () => {
    expect(
      hasActiveOverride({
        aliasName: null,
        overrideAssetClass: null,
        overrideExposureRegion: null,
        notes: null,
      })
    ).toBe(false);
    expect(hasActiveOverride(null)).toBe(false);
    expect(
      hasActiveOverride({
        aliasName: "My ETF",
        overrideAssetClass: null,
        overrideExposureRegion: null,
        notes: null,
      })
    ).toBe(true);
  });
});

describe("Taxonomy Zod contracts", () => {
  it("normalizes empty strings to null in UpsertOverrideSchema", () => {
    const parsed = UpsertOverrideSchema.parse({
      aliasName: "   ",
      overrideAssetClass: null,
      overrideExposureRegion: "  Europe  ",
      notes: "",
    });
    expect(parsed).toEqual({
      aliasName: null,
      overrideAssetClass: null,
      overrideExposureRegion: "Europe",
      notes: null,
    });
  });

  it("strips leading # and validates CreateTagSchema", () => {
    const parsed = CreateTagSchema.parse({
      name: "  #retirement  ",
      colorToken: "viz-2",
    });
    expect(parsed).toEqual({
      name: "retirement",
      colorToken: "viz-2",
    });

    expect(() => CreateTagSchema.parse({ name: "###" })).toThrow();
    expect(() =>
      CreateTagSchema.parse({ name: "valid", colorToken: "invalid-token" })
    ).toThrow();
  });

  it("requires at least one field in UpdateTagSchema", () => {
    expect(() => UpdateTagSchema.parse({})).toThrow();
    expect(UpdateTagSchema.parse({ colorToken: "viz-4" })).toEqual({
      colorToken: "viz-4",
    });
  });

  it("deduplicates tagIds in SetInstrumentTagsSchema", () => {
    const tagId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const parsed = SetInstrumentTagsSchema.parse({ tagIds: [tagId, tagId] });
    expect(parsed.tagIds).toEqual([tagId]);
  });

  it("parses InstrumentQuerySchema defaults and booleans", () => {
    const parsed = InstrumentQuerySchema.parse({
      q: "  VWCE ",
      overriddenOnly: "true",
      limit: "25",
    });
    expect(parsed.q).toBe("VWCE");
    expect(parsed.overriddenOnly).toBe(true);
    expect(parsed.limit).toBe(25);
  });
});
