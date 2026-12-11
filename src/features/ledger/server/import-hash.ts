import crypto from "node:crypto";
import { formatScale } from "@/features/ledger/server/decimal-math";
import type { TransactionType } from "@/lib/contracts/common";

export interface ImportHashFields {
  accountId: string;
  executedAt: Date | string;
  instrumentId: string;
  type: TransactionType;
  quantity: string;
  unitPrice: string;
  currency: string;
  fee: string;
  splitRatio: string | null | undefined;
}

/**
 * Deterministic SHA-256 transaction fingerprint per ADR-0003:
 * accountId|executedAtIsoUtcMs|instrumentId|type|qty(10dp)|unitPrice(8dp)|currency|fee(4dp)|splitRatio(8dp_or_empty)
 */
export function computeTransactionImportHash(fields: ImportHashFields): string {
  const executedDate =
    fields.executedAt instanceof Date
      ? fields.executedAt
      : new Date(fields.executedAt);
  if (Number.isNaN(executedDate.getTime())) {
    throw new Error("Invalid executedAt passed to computeTransactionImportHash");
  }

  const canonicalParts = [
    fields.accountId.trim().toLowerCase(),
    executedDate.toISOString(),
    fields.instrumentId.trim().toLowerCase(),
    fields.type,
    formatScale(fields.quantity, 10),
    formatScale(fields.unitPrice, 8),
    fields.currency.trim().toUpperCase(),
    formatScale(fields.fee, 4),
    fields.splitRatio !== null &&
    fields.splitRatio !== undefined &&
    fields.splitRatio.trim() !== ""
      ? formatScale(fields.splitRatio, 8)
      : "",
  ];

  return crypto
    .createHash("sha256")
    .update(canonicalParts.join("|"), "utf8")
    .digest("hex");
}
