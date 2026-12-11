import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api-error";
import {
  assertSelfTenantAccess,
  type AuthenticatedSession,
} from "@/lib/auth-guards";

describe("auth-guards Privacy-by-Design isolation", () => {
  const adminSession: AuthenticatedSession = {
    user: {
      id: "99999999-9999-4999-8999-999999999999",
      email: "admin@example.com",
      name: "Admin",
      role: "ADMIN",
      tier: "PRO",
      status: "ACTIVE",
      baseCurrency: "PLN",
      privacyMode: false,
    },
    session: {
      id: "sess-1",
      token: "tok",
      expiresAt: new Date(Date.now() + 60_000),
    },
  };

  it("denies ADMIN or USER attempting cross-tenant portfolio inspection with 403", () => {
    expect(() =>
      assertSelfTenantAccess(
        adminSession,
        "11111111-1111-4111-8111-111111111111"
      )
    ).toThrow(ApiError);

    try {
      assertSelfTenantAccess(
        adminSession,
        "11111111-1111-4111-8111-111111111111"
      );
    } catch (err) {
      expect((err as ApiError).status).toBe(403);
      expect((err as ApiError).code).toBe("TENANT_ACCESS_FORBIDDEN");
    }
  });

  it("permits access to own userId or omitted target", () => {
    expect(() =>
      assertSelfTenantAccess(adminSession, adminSession.user.id)
    ).not.toThrow();
    expect(() => assertSelfTenantAccess(adminSession, null)).not.toThrow();
  });
});
