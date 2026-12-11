import crypto from "node:crypto";

export interface InviteRecordCheck {
  id: string;
  maxUses: number;
  usedCount: number;
  revokedAt: Date | null;
  expiresAt: Date | null;
}

export type InviteValidationResult =
  | { valid: true }
  | {
      valid: false;
      reason:
        | "INVITE_INVALID"
        | "INVITE_REVOKED"
        | "INVITE_EXPIRED"
        | "INVITE_EXHAUSTED";
    };

export const STARTER_ACCOUNTS = [
  { name: "XTB", brokerType: "XTB", currency: "PLN" },
  { name: "mBank", brokerType: "MBANK", currency: "PLN" },
  { name: "IKE", brokerType: "IKE", currency: "PLN" },
  { name: "IKZE", brokerType: "IKZE", currency: "PLN" },
  { name: "Crypto", brokerType: "CRYPTO", currency: "PLN" },
] as const;

export function normalizeInviteCode(raw: string): string {
  return raw.trim().toUpperCase();
}

export function hashInviteCode(normalizedCode: string): string {
  return crypto.createHash("sha256").update(normalizedCode).digest("hex");
}

export function validateInviteRecord(
  record: InviteRecordCheck | null | undefined,
  now: Date = new Date()
): InviteValidationResult {
  if (!record) {
    return { valid: false, reason: "INVITE_INVALID" };
  }
  if (record.revokedAt !== null) {
    return { valid: false, reason: "INVITE_REVOKED" };
  }
  if (record.expiresAt !== null && record.expiresAt.getTime() <= now.getTime()) {
    return { valid: false, reason: "INVITE_EXPIRED" };
  }
  if (record.usedCount >= record.maxUses) {
    return { valid: false, reason: "INVITE_EXHAUSTED" };
  }
  return { valid: true };
}
