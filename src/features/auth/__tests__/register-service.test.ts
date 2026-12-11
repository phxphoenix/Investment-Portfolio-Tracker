import { describe, expect, it } from "vitest";
import {
  hashInviteCode,
  normalizeInviteCode,
  validateInviteRecord,
} from "@/features/auth/server/invite-utils";

describe("Invite-only registration & code hashing (AC-14)", () => {
  it("normalizes invite codes deterministically and hashes with SHA-256", () => {
    const a = normalizeInviteCode("  inv-2026-alpha ");
    const b = normalizeInviteCode("INV-2026-ALPHA");
    expect(a).toBe("INV-2026-ALPHA");
    expect(hashInviteCode(a)).toBe(hashInviteCode(b));
    expect(hashInviteCode(a)).toHaveLength(64);
  });

  it("rejects missing, revoked, expired, or exhausted invite codes", () => {
    const now = new Date("2026-12-11T12:00:00Z");

    expect(validateInviteRecord(null, now)).toEqual({
      valid: false,
      reason: "INVITE_INVALID",
    });

    expect(
      validateInviteRecord(
        {
          id: "1",
          maxUses: 1,
          usedCount: 1,
          revokedAt: null,
          expiresAt: null,
        },
        now
      )
    ).toEqual({
      valid: false,
      reason: "INVITE_EXHAUSTED",
    });

    expect(
      validateInviteRecord(
        {
          id: "1",
          maxUses: 1,
          usedCount: 0,
          revokedAt: new Date("2026-12-10T00:00:00Z"),
          expiresAt: null,
        },
        now
      )
    ).toEqual({
      valid: false,
      reason: "INVITE_REVOKED",
    });

    expect(
      validateInviteRecord(
        {
          id: "1",
          maxUses: 1,
          usedCount: 0,
          revokedAt: null,
          expiresAt: new Date("2026-12-10T00:00:00Z"),
        },
        now
      )
    ).toEqual({
      valid: false,
      reason: "INVITE_EXPIRED",
    });

    expect(
      validateInviteRecord(
        {
          id: "1",
          maxUses: 1,
          usedCount: 0,
          revokedAt: null,
          expiresAt: new Date("2026-12-20T00:00:00Z"),
        },
        now
      )
    ).toEqual({ valid: true });
  });
});
