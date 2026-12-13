import crypto from "node:crypto";
import type { TenantDb } from "@/db/rls";
import { adminAuditLogs } from "@/db/schema";
import {
  hashInviteCode,
  normalizeInviteCode,
} from "@/features/auth/server/invite-utils";

export interface AdminAuditEntryInput {
  adminUserId: string;
  action: string;
  targetType: string;
  targetId: string;
  metadata?: Record<string, unknown>;
  correlationId?: string | null;
}

/**
 * Appends an immutable entry to `admin_audit_logs` inside the caller's
 * active `withAdminTransaction` (`admin_catalog` or `admin_directory`).
 */
export async function writeAdminAuditLog(
  db: TenantDb,
  entry: AdminAuditEntryInput
): Promise<void> {
  await db.insert(adminAuditLogs).values({
    adminUserId: entry.adminUserId,
    action: entry.action,
    targetType: entry.targetType,
    targetId: entry.targetId,
    metadata: entry.metadata ?? {},
    correlationId: entry.correlationId ?? null,
  });
}

const INVITE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function randomSegment(length: number): string {
  const bytes = crypto.randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i += 1) {
    out += INVITE_ALPHABET[bytes[i]! % INVITE_ALPHABET.length]!;
  }
  return out;
}

export interface GeneratedInviteCode {
  plaintextCode: string;
  codeHash: string;
  codePrefix: string;
}

/**
 * Generates a cryptographically random invite code (`INV-XXXX-XXXX-XXXX`),
 * returning the plaintext once alongside its SHA-256 hash and safe prefix.
 */
export function generateSecureInviteCode(): GeneratedInviteCode {
  const plaintextCode = `INV-${randomSegment(4)}-${randomSegment(4)}-${randomSegment(4)}`;
  const normalized = normalizeInviteCode(plaintextCode);
  return {
    plaintextCode,
    codeHash: hashInviteCode(normalized),
    codePrefix: normalized.slice(0, 8),
  };
}
