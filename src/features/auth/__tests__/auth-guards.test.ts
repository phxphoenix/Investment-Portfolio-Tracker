import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-error";

const mockHeaders = vi.fn<() => Promise<Headers>>();
const mockWithAuthTransaction = vi.fn();
const mockRunInAuthTx = vi.fn();
const mockGetSession = vi.fn();

vi.mock("next/headers", () => ({
  headers: () => mockHeaders(),
}));

vi.mock("@/db/client", () => ({
  withAuthTransaction: (...args: unknown[]) => mockWithAuthTransaction(...args),
}));

vi.mock("@/features/auth/server/auth", () => ({
  runInAuthTx: (fn: () => Promise<unknown>) => mockRunInAuthTx(fn),
  getAuth: () => ({
    api: {
      getSession: (...args: unknown[]) => mockGetSession(...args),
    },
  }),
}));

import {
  assertSelfTenantAccess,
  type AuthenticatedSession,
  getOptionalSession,
  requireSession,
} from "@/lib/auth-guards";

describe("auth-guards session resolution & Privacy-by-Design isolation", () => {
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

  beforeEach(() => {
    vi.clearAllMocks();
    mockHeaders.mockResolvedValue(new Headers());
    mockRunInAuthTx.mockImplementation((fn: () => Promise<unknown>) => fn());
  });

  it("short-circuits getOptionalSession and requireSession without DB calls when no Better Auth session cookie is present", async () => {
    // Simulate DB outage / missing DATABASE_URL if auth DB layer were invoked
    mockRunInAuthTx.mockRejectedValue(
      new Error("DATABASE_URL is not configured")
    );
    mockWithAuthTransaction.mockRejectedValue(
      new Error("DATABASE_URL is not configured")
    );

    await expect(getOptionalSession(new Headers())).resolves.toBeNull();
    await expect(
      getOptionalSession(new Headers({ cookie: "ui_theme=dark; foo=bar" }))
    ).resolves.toBeNull();
    await expect(
      getOptionalSession(
        new Headers({ cookie: "better-auth.session_token=" })
      )
    ).resolves.toBeNull();

    // Also verifies implicit next/headers path when requestHeaders is omitted
    await expect(getOptionalSession()).resolves.toBeNull();

    await expect(requireSession(new Headers())).rejects.toMatchObject({
      status: 401,
      code: "UNAUTHORIZED",
    });

    expect(mockRunInAuthTx).not.toHaveBeenCalled();
    expect(mockGetSession).not.toHaveBeenCalled();
    expect(mockWithAuthTransaction).not.toHaveBeenCalled();
  });

  it("resolves ACTIVE session for standard and __Secure- session cookies", async () => {
    mockGetSession.mockResolvedValue({
      user: { id: "user-1" },
      session: {
        id: "sess-1",
        token: "tok-1",
        expiresAt: "2026-12-20T00:00:00.000Z",
      },
    });
    mockWithAuthTransaction.mockImplementation(
      async (fn: (_tx: unknown, client: { query: () => unknown }) => unknown) =>
        fn(
          {},
          {
            query: async () => ({
              rows: [
                {
                  id: "user-1",
                  email: "investor@example.com",
                  name: "Alex",
                  role: "USER",
                  tier: "FREE",
                  status: "ACTIVE",
                  base_currency: "PLN",
                  privacy_mode: true,
                },
              ],
            }),
          }
        )
    );

    const session = await getOptionalSession(
      new Headers({ cookie: "__Secure-better-auth.session_token=valid.token" })
    );

    expect(session).not.toBeNull();
    expect(session?.user).toEqual({
      id: "user-1",
      email: "investor@example.com",
      name: "Alex",
      role: "USER",
      tier: "FREE",
      status: "ACTIVE",
      baseCurrency: "PLN",
      privacyMode: true,
    });
    expect(mockRunInAuthTx).toHaveBeenCalledTimes(1);
    expect(mockGetSession).toHaveBeenCalledTimes(1);
    expect(mockWithAuthTransaction).toHaveBeenCalledTimes(1);
  });

  it("treats SUSPENDED user sessions as null in getOptionalSession while rejecting API calls with 403 ACCOUNT_SUSPENDED in requireSession", async () => {
    mockGetSession.mockResolvedValue({
      user: { id: "user-suspended" },
      session: {
        id: "sess-susp",
        token: "tok-susp",
        expiresAt: "2026-12-20T00:00:00.000Z",
      },
    });
    mockWithAuthTransaction.mockImplementation(
      async (fn: (_tx: unknown, client: { query: () => unknown }) => unknown) =>
        fn(
          {},
          {
            query: async () => ({
              rows: [
                {
                  id: "user-suspended",
                  email: "suspended@example.com",
                  name: "Suspended User",
                  role: "USER",
                  tier: "FREE",
                  status: "SUSPENDED",
                  base_currency: "PLN",
                  privacy_mode: false,
                },
              ],
            }),
          }
        )
    );

    const headersWithCookie = new Headers({
      cookie: "better-auth.session_token=tok-susp",
    });

    await expect(getOptionalSession(headersWithCookie)).resolves.toBeNull();
    await expect(requireSession(headersWithCookie)).rejects.toMatchObject({
      status: 403,
      code: "ACCOUNT_SUSPENDED",
    });
  });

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
