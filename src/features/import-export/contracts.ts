import { z } from "zod";
import {
  type NormalizedTransactionFields,
  RawTransactionFieldsSchema,
  validateAndNormalizeTransactionFields,
  IsoTimestampStringSchema,
} from "@/features/ledger/contracts";
import {
  type MarketMic,
  type TransactionType,
  TransactionTypeSchema,
  UuidSchema,
} from "@/lib/contracts/common";

export const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_IMPORT_ROWS = 10_000;
export const MAX_IMPORT_COLUMNS = 256;
export const MAX_XLSX_UNCOMPRESSED_BYTES = 50 * 1024 * 1024; // 50 MB zip-bomb ceiling

export const ImportPresetSchema = z.enum([
  "universal",
  "xtb",
  "mbank",
  "custom",
]);
export type ImportPreset = z.infer<typeof ImportPresetSchema>;

export const PreviewRowStatusSchema = z.enum([
  "VALID_NEW",
  "DUPLICATE",
  "ERROR",
]);
export type PreviewRowStatus = z.infer<typeof PreviewRowStatusSchema>;

export const ColumnMappingSchema = z.object({
  executedAt: z.string().trim().min(1).optional(),
  symbol: z.string().trim().min(1).optional(),
  isin: z.string().trim().min(1).optional(),
  mic: z.string().trim().min(1).optional(),
  type: z.string().trim().min(1).optional(),
  quantity: z.string().trim().min(1).optional(),
  unitPrice: z.string().trim().min(1).optional(),
  amount: z.string().trim().min(1).optional(),
  currency: z.string().trim().min(1).optional(),
  fxRateToBase: z.string().trim().min(1).optional(),
  fee: z.string().trim().min(1).optional(),
  splitRatio: z.string().trim().min(1).optional(),
  accountName: z.string().trim().min(1).optional(),
  notes: z.string().trim().min(1).optional(),
});
export type ColumnMapping = z.infer<typeof ColumnMappingSchema>;

export interface ImportRowValidationError {
  field: string;
  code: string;
  message: string;
}

export interface ImportPreviewRowDto {
  rowNumber: number;
  status: PreviewRowStatus;
  executedAt: string | null;
  ticker: string | null;
  isin: string | null;
  mic: MarketMic | null;
  type: TransactionType | null;
  quantity: string | null;
  unitPrice: string | null;
  currency: string | null;
  fxRateToBase: string | null;
  fee: string | null;
  splitRatio: string | null;
  accountId: string | null;
  accountName: string | null;
  instrumentId: string | null;
  notes: string | null;
  importHash: string | null;
  duplicateReason: string | null;
  errors: ImportRowValidationError[];
  candidate: NormalizedTransactionFields | null;
}

export interface ImportPreviewResponseDto {
  fileName: string;
  preset: ImportPreset;
  detectedHeaders: string[];
  suggestedMapping: ColumnMapping;
  appliedMapping: ColumnMapping;
  totalRows: number;
  newRows: number;
  duplicateRows: number;
  errorRows: number;
  items: ImportPreviewRowDto[];
}

export const PreviewImportJsonSchema = z
  .object({
    fileName: z.string().trim().min(1).max(255).default("import.csv"),
    preset: ImportPresetSchema.default("universal"),
    defaultAccountId: UuidSchema.optional(),
    columnMapping: ColumnMappingSchema.optional(),
    csvText: z.string().optional(),
    rows: z.array(z.record(z.string(), z.unknown())).max(MAX_IMPORT_ROWS).optional(),
  })
  .refine(
    (val) => val.csvText !== undefined || val.rows !== undefined,
    { message: "Either csvText or rows must be provided" }
  );

export const CommitCandidateItemSchema = RawTransactionFieldsSchema.extend({
  rowNumber: z.number().int().min(1).optional(),
})
  .superRefine((input, ctx) => {
    validateAndNormalizeTransactionFields(input, ctx);
  })
  .transform((input) => {
    const dummyIssues = {
      addIssue: () => {},
      path: [],
    } as unknown as z.RefinementCtx;
    const normalized = validateAndNormalizeTransactionFields(input, dummyIssues);
    return {
      ...normalized,
      rowNumber: input.rowNumber ?? 0,
    };
  });

export const CommitImportJsonSchema = z.union([
  z.object({
    items: z.array(z.unknown()).max(MAX_IMPORT_ROWS),
    skippedDuplicateCount: z.number().int().min(0).default(0),
    errorCount: z.number().int().min(0).default(0),
  }),
  z.object({
    fileName: z.string().trim().min(1).max(255).default("import.csv"),
    preset: ImportPresetSchema.default("universal"),
    defaultAccountId: UuidSchema.optional(),
    columnMapping: ColumnMappingSchema.optional(),
    csvText: z.string(),
  }),
]);

export interface ImportCommitResponseDto {
  importedCount: number;
  skippedDuplicateCount: number;
  errorCount: number;
  importedIds: string[];
}

export const ExportQuerySchema = z.object({
  accountId: z.union([z.literal("all"), UuidSchema]).optional(),
  type: TransactionTypeSchema.optional(),
  from: IsoTimestampStringSchema.optional(),
  to: IsoTimestampStringSchema.optional(),
});
export type ExportQuery = z.infer<typeof ExportQuerySchema>;

export interface UniversalExportRow {
  executed_at: string;
  account_name: string;
  broker_type: string;
  ticker: string;
  mic: string;
  isin: string;
  instrument_name: string;
  type: string;
  quantity: string;
  unit_price: string;
  currency: string;
  fx_rate_to_base: string;
  fee: string;
  split_ratio: string;
  notes: string;
  import_hash: string;
}
