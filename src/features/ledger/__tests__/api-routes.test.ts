import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-error";
import type { AuthenticatedSession } from "@/lib/auth-guards";

const mockRequireSession = vi.fn();

vi.mock("@/lib/auth-guards", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth-guards")>();
  return {
    ...actual,
    requireSession: (...args: unknown[]) => mockRequireSession(...args),
  };
});

import {
  DELETE as deleteAccountRoute,
  PATCH as patchAccountRoute,
} from "@/app/api/accounts/[id]/route";
import { GET as getAccounts, POST as postAccount } from "@/app/api/accounts/route";
import { GET as getHoldingsRoute } from "@/app/api/holdings/route";
import {
  DELETE as deleteTransactionRoute,
  GET as getTransactionRoute,
  PATCH as patchTransactionRoute,
} from "@/app/api/transactions/[id]/route";
import {
  GET as getTransactions,
  POST as postTransaction,
} from "@/app/api/transactions/route";

const ADMIN_SESSION: AuthenticatedSession = {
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
    id: "sess-admin",
    token: "tok-admin",
    expiresAt: new Date(Date.now() + 60_000),
  },
};

const USER_A_ID = "11111111-1111-4111-8111-111111111111";

describe("Ledger Route Handlers security boundaries (AC-15, AC-16)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns RFC 9457 401 when unauthenticated", async () => {
    mockRequireSession.mockRejectedValue(
      new ApiError({
        status: 401,
        code: "UNAUTHORIZED",
        title: "Authentication Required",
        detail: "Sign in to access this resource.",
      })
    );

    const res = await getTransactions(
      new Request("http://localhost:3000/api/transactions")
    );
    expect(res.status).toBe(401);
    expect(res.headers.get("Content-Type")).toContain("application/problem+json");
    const body = await res.json();
    expect(body.code).toBe("UNAUTHORIZED");
  });

  it("denies ADMIN attempting cross-tenant query parameter or body userId impersonation with 403", async () => {
    mockRequireSession.mockResolvedValue(ADMIN_SESSION);

    const accRes = await getAccounts(
      new Request(`http://localhost:3000/api/accounts?userId=${USER_A_ID}`)
    );
    expect(accRes.status).toBe(403);
    expect((await accRes.json()).code).toBe("TENANT_ACCESS_FORBIDDEN");

    const holdRes = await getHoldingsRoute(
      new Request(`http://localhost:3000/api/holdings`, {
        headers: { "x-impersonate-user-id": USER_A_ID },
      })
    );
    expect(holdRes.status).toBe(403);
    expect((await holdRes.json()).code).toBe("TENANT_ACCESS_FORBIDDEN");

    const postRes = await postTransaction(
      new Request("http://localhost:3000/api/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: USER_A_ID }),
      })
    );
    expect(postRes.status).toBe(403);
    expect((await postRes.json()).code).toBe("TENANT_ACCESS_FORBIDDEN");
  });

  it("returns 400 INVALID_JSON on malformed JSON payloads", async () => {
    mockRequireSession.mockResolvedValue({
      ...ADMIN_SESSION,
      user: { ...ADMIN_SESSION.user, id: USER_A_ID, role: "USER" },
    });

    const res = await postAccount(
      new Request("http://localhost:3000/api/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{bad-json",
      })
    );
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("INVALID_JSON");
  });

  it("returns RFC 9457 400 on malformed UUID dynamic route params", async () => {
    mockRequireSession.mockResolvedValue({
      ...ADMIN_SESSION,
      user: { ...ADMIN_SESSION.user, id: USER_A_ID, role: "USER" },
    });

    const badParams = { params: Promise.resolve({ id: "not-a-uuid" }) };

    const getRes = await getTransactionRoute(
      new Request("http://localhost:3000/api/transactions/not-a-uuid"),
      badParams
    );
    expect(getRes.status).toBe(400);
    expect(getRes.headers.get("Content-Type")).toContain("application/problem+json");

    const delTxRes = await deleteTransactionRoute(
      new Request("http://localhost:3000/api/transactions/not-a-uuid", {
        method: "DELETE",
      }),
      badParams
    );
    expect(delTxRes.status).toBe(400);

    const patchTxRes = await patchTransactionRoute(
      new Request("http://localhost:3000/api/transactions/not-a-uuid", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notes: "test" }),
      }),
      badParams
    );
    expect(patchTxRes.status).toBe(400);

    const patchAccRes = await patchAccountRoute(
      new Request("http://localhost:3000/api/accounts/not-a-uuid", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Test" }),
      }),
      badParams
    );
    expect(patchAccRes.status).toBe(400);

    const delAccRes = await deleteAccountRoute(
      new Request("http://localhost:3000/api/accounts/not-a-uuid", {
        method: "DELETE",
      }),
      badParams
    );
    expect(delAccRes.status).toBe(400);
  });
});
