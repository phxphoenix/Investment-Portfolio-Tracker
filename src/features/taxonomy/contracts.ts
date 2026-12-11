import { z } from "zod";
import {
  type AssetClass,
  AssetClassSchema,
  type MarketMic,
  MarketMicSchema,
  type TagColorToken,
  TagColorTokenSchema,
  UuidSchema,
} from "@/lib/contracts/common";

export const EXPOSURE_REGION_PRESETS = [
  "Global",
  "Developed Markets",
  "Emerging Markets",
  "US",
  "Europe",
  "Poland",
  "Asia-Pacific",
  "Crypto / Decentralized",
  "Other",
] as const;

export const TAG_COLOR_TOKENS: readonly TagColorToken[] = [
  "viz-1",
  "viz-2",
  "viz-3",
  "viz-4",
  "viz-5",
  "viz-6",
] as const;

const OptionalTrimmedString = (maxLength: number) =>
  z
    .union([z.string(), z.null(), z.undefined()])
    .transform((val) => {
      if (val === undefined || val === null) return null;
      const trimmed = val.trim();
      return trimmed.length === 0 ? null : trimmed;
    })
    .refine(
      (val) => val === null || val.length <= maxLength,
      `Must be at most ${maxLength} characters`
    );

export const UpsertOverrideSchema = z.object({
  aliasName: OptionalTrimmedString(120),
  overrideAssetClass: AssetClassSchema.nullable().optional().default(null),
  overrideExposureRegion: OptionalTrimmedString(80),
  notes: OptionalTrimmedString(500),
});
export type UpsertOverrideInput = z.infer<typeof UpsertOverrideSchema>;

export const TagNameSchema = z
  .string()
  .trim()
  .transform((val) => val.replace(/^#+/, "").trim())
  .pipe(
    z
      .string()
      .min(1, "Tag name is required")
      .max(40, "Tag name must be at most 40 characters")
      .regex(
        /^[a-zA-Z0-9][a-zA-Z0-9 _-]*$/,
        "Tag name must start with a letter or number and contain only letters, numbers, spaces, hyphens, or underscores"
      )
  );

export const CreateTagSchema = z.object({
  name: TagNameSchema,
  colorToken: TagColorTokenSchema.default("viz-1"),
});
export type CreateTagInput = z.infer<typeof CreateTagSchema>;

export const UpdateTagSchema = z
  .object({
    name: TagNameSchema.optional(),
    colorToken: TagColorTokenSchema.optional(),
  })
  .refine(
    (data) => data.name !== undefined || data.colorToken !== undefined,
    "At least one field (name or colorToken) must be provided"
  );
export type UpdateTagInput = z.infer<typeof UpdateTagSchema>;

export const SetInstrumentTagsSchema = z.object({
  tagIds: z
    .array(UuidSchema)
    .max(20, "An instrument can have at most 20 custom tags")
    .transform((ids) => Array.from(new Set(ids))),
});
export type SetInstrumentTagsInput = z.infer<typeof SetInstrumentTagsSchema>;

export const InstrumentQuerySchema = z.object({
  q: z
    .string()
    .trim()
    .max(100)
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
  assetClass: AssetClassSchema.optional(),
  mic: MarketMicSchema.optional(),
  tagId: UuidSchema.optional(),
  overriddenOnly: z
    .union([z.boolean(), z.enum(["true", "false"])])
    .optional()
    .transform((v) => v === true || v === "true"),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});
export type InstrumentQuery = z.infer<typeof InstrumentQuerySchema>;

export interface TagSummaryDto {
  id: string;
  name: string;
  colorToken: TagColorToken;
}

export interface TagDto extends TagSummaryDto {
  instrumentCount: number;
  createdAt: string;
}

export interface InstrumentGlobalDefaultsDto {
  name: string;
  assetClass: AssetClass;
  exposureRegion: string;
  listingCountry: string;
  mic: MarketMic;
  currency: string;
}

export interface InstrumentOverrideDto {
  aliasName: string | null;
  overrideAssetClass: AssetClass | null;
  overrideExposureRegion: string | null;
  notes: string | null;
  updatedAt: string;
}

export interface EffectiveInstrumentDto {
  id: string;
  isin: string | null;
  ticker: string;
  mic: MarketMic;
  currency: string;
  listingCountry: string;
  isActive: boolean;
  verified: boolean;
  displayName: string;
  assetClass: AssetClass;
  exposureRegion: string;
  hasOverride: boolean;
  globalDefaults: InstrumentGlobalDefaultsDto;
  override: InstrumentOverrideDto | null;
  tags: TagSummaryDto[];
}
