import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-error";

const mockRequireAdmin = vi.fn();
vi.mock("@/lib/auth-guards", () => ({
  requireAdmin: (...args: unknown[]) => mockRequireAdmin(...args),
}));

const mockListAdminInstruments = vi.fn();
const mockCreateAdminInstrument = vi.fn();
const mockUpdateAdminInstrument = vi.fn();
const mockGetDataHealthSummary = vi.fn();
const mockTriggerManualMarketSync = vi.fn();
const mockListAdminUsers = vi.fn();
const mockUpdateAdminUser = vi.fn();
const mockListAdminInvites = vi.fn();
const mockCreateAdminInvite = vi.fn();
const mockRevokeAdminInvite = vi.fn();
const mockListAdminAuditLogs = vi.fn();

vi.mock("@/features/admin/server/admin-service", () => ({
  listAdminInstruments: (...args: unknown[]) => mockListAdminInstruments(...args),
  createAdminInstrument: (...args: unknown[]) =>
    mockCreateAdminInstrument(...args),
  updateAdminInstrument: (...args: unknown[]) =>
    mockUpdateAdminInstrument(...args),
  deleteAdminInstrument: vi.fn(),
  getDataHealthSummary: (...args: unknown[]) => mockGetDataHealthSummary(...args),
  triggerManualMarketSync: (...args: unknown[]) =>
    mockTriggerManualMarketSync(...args),
  listAdminUsers: (...args: unknown[]) => mockListAdminUsers(...args),
  updateAdminUser: (...args: unknown[]) => mockUpdateAdminUser(...args),
  listAdminInvites: (...args: unknown[]) => mockListAdminInvites(...args),
  createAdminInvite: (...args: unknown[]) => mockCreateAdminInvite(...args),
  revokeAdminInvite: (...args: unknown[]) => mockRevokeAdminInvite(...args),
  listAdminAuditLogs: (...args: unknown[]) => mockListAdminAuditLogs(...args),
}));

import { GET as getAuditLogs } from "@/app/api/admin/audit-logs/route";
import { GET as getDataHealth } from "@/app/api/admin/data-health/route";
import { POST as postManualSync } from "@/app/api/admin/data-health/sync/route";
import {
  DELETE as deleteInstrument,
  PATCH as patchInstrument,
} from "@/app/api/admin/instruments/[id]/route";
import {
  GET as getInstruments,
  POST as postInstrument,
} from "@/app/api/admin/instruments/route";
import { DELETE as deleteInvite } from "@/app/api/admin/invites/[id]/route";
import {
  GET as getInvites,
  POST as postInvite,
} from "@/app/api/admin/invites/route";
import { PATCH as patchUser } from "@/app/api/admin/users/[id]/route";
import { GET as getUsers } from "@/app/api/admin/users/route";
import { generateSecureInviteCode } from "@/features/admin/server/audit";
import {
  hashInviteCode,
  normalizeInviteCode,
} from "@/features/auth/server/invite-utils";

const ADMIN_ID = "99999999-9999-4999-8999-999999999999";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const INVITE_ID = "33333333-3333-4333-8333-333333333333";

const adminSession = {
  user: {
    id: ADMIN_ID,
    email: "admin@example.com",
    name: "Admin",
    role: "ADMIN" as const,
    tier: "PRO" as const,
    status: "ACTIVE" as const,
    baseCurrency: "PLN",
    privacyMode: false,
  },
  session: {
    id: "sess-1",
    token: "tok-1",
    expiresAt: new Date(Date.now() + 60_000),
  },
};

describe("Admin API Routes & RBAC Boundary (AC-16)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("denies non-admin USER role with 403 application/problem+json across all admin endpoints", async () => {
    mockRequireAdmin.mockRejectedValue(
      new ApiError({
        status: 403,
        code: "FORBIDDEN",
        title: "Administrator Access Required",
        detail: "You do not have permission to access administrative endpoints.",
      })
    );

    const responses = await Promise.all([
      getInstruments(new Request("http://localhost/api/admin/instruments")),
      getDataHealth(new Request("http://localhost/api/admin/data-health")),
      getUsers(new Request("http://localhost/api/admin/users")),
      getInvites(new Request("http://localhost/api/admin/invites")),
      getAuditLogs(new Request("http://localhost/api/admin/audit-logs")),
    ]);

    for (const res of responses) {
      expect(res.status).toBe(403);
      expect(res.headers.get("content-type")).toContain(
        "application/problem+json"
      );
      const body = (await res.json()) as { code: string };
      expect(body.code).toBe("FORBIDDEN");
    }
  });

  it("returns 401 UNAUTHORIZED for unauthenticated callers", async () => {
    mockRequireAdmin.mockRejectedValue(
      new ApiError({
        status: 401,
        code: "UNAUTHORIZED",
        title: "Authentication Required",
        detail: "Sign in to access this resource.",
      })
    );

    const res = await getUsers(new Request("http://localhost/api/admin/users"));
    expect(res.status).toBe(401);
  });

  it("allows ADMIN to create a global instrument via POST /api/admin/instruments", async () => {
    mockRequireAdmin.mockResolvedValue(adminSession);
    mockCreateAdminInstrument.mockResolvedValue({
      id: "44444444-4444-4444-8444-444444444444",
      ticker: "VWCE.DE",
      mic: "XETR",
      isin: "IE00BK5BQT80",
      name: "Vanguard FTSE All-World UCITS ETF",
      assetClass: "ETF",
      listingCountry: "DE",
      exposureRegion: "Global",
      currency: "EUR",
      providerSymbolMap: {},
      isActive: true,
      verified: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    const req = new Request("http://localhost/api/admin/instruments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ticker: "vwce.de",
        mic: "XETR",
        isin: "IE00BK5BQT80",
        name: "Vanguard FTSE All-World UCITS ETF",
        assetClass: "ETF",
        listingCountry: "DE",
        exposureRegion: "Global",
        currency: "eur",
      }),
    });

    const res = await postInstrument(req);
    expect(res.status).toBe(201);
    const body = (await res.json()) as { item: { ticker: string } };
    expect(body.item.ticker).toBe("VWCE.DE");
    expect(mockCreateAdminInstrument).toHaveBeenCalledWith(
      ADMIN_ID,
      expect.objectContaining({ ticker: "VWCE.DE", currency: "EUR" }),
      expect.any(String)
    );
  });

  it("returns 400 SELF_MODIFICATION_FORBIDDEN when admin attempts self-suspension", async () => {
    mockRequireAdmin.mockResolvedValue(adminSession);
    mockUpdateAdminUser.mockRejectedValue(
      new ApiError({
        status: 400,
        code: "SELF_MODIFICATION_FORBIDDEN",
        title: "Self-Suspension Not Allowed",
        detail: "Administrators cannot suspend their own account.",
      })
    );

    const req = new Request(`http://localhost/api/admin/users/${ADMIN_ID}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "SUSPENDED" }),
    });

    const res = await patchUser(req, {
      params: Promise.resolve({ id: ADMIN_ID }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe("SELF_MODIFICATION_FORBIDDEN");
  });

  it("creates and revokes invite codes via POST/DELETE /api/admin/invites", async () => {
    mockRequireAdmin.mockResolvedValue(adminSession);
    mockCreateAdminInvite.mockResolvedValue({
      plaintextCode: "INV-ABCD-EFGH-2345",
      invite: {
        id: INVITE_ID,
        codePrefix: "INV-ABCD",
        maxUses: 1,
        usedCount: 0,
        status: "ACTIVE",
        expiresAt: null,
        revokedAt: null,
        consumedAt: null,
        note: "Beta",
        createdAt: new Date().toISOString(),
      },
    });
    mockRevokeAdminInvite.mockResolvedValue({
      id: INVITE_ID,
      codePrefix: "INV-ABCD",
      maxUses: 1,
      usedCount: 0,
      status: "REVOKED",
      expiresAt: null,
      revokedAt: new Date().toISOString(),
      consumedAt: null,
      note: "Beta",
      createdAt: new Date().toISOString(),
    });

    const createRes = await postInvite(
      new Request("http://localhost/api/admin/invites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ maxUses: 1, note: "Beta" }),
      })
    );
    expect(createRes.status).toBe(201);
    const createdBody = (await createRes.json()) as { plaintextCode: string };
    expect(createdBody.plaintextCode).toBe("INV-ABCD-EFGH-2345");

    const revokeRes = await deleteInvite(
      new Request(`http://localhost/api/admin/invites/${INVITE_ID}`, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: INVITE_ID }) }
    );
    expect(revokeRes.status).toBe(200);
    const revokedBody = (await revokeRes.json()) as { item: { status: string } };
    expect(revokedBody.item.status).toBe("REVOKED");
  });

  it("triggers manual market sync via POST /api/admin/data-health/sync", async () => {
    mockRequireAdmin.mockResolvedValue(adminSession);
    mockTriggerManualMarketSync.mockResolvedValue({
      jobId: "55555555-5555-4555-8555-555555555555",
      jobType: "FULL",
      status: "SUCCESS",
      activeInstrumentCount: 5,
      fetchedQuotesCount: 5,
      failedQuotesCount: 0,
      fetchedFxCount: 7,
      failedFxCount: 0,
      failedTickers: [],
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
    });

    const res = await postManualSync(
      new Request("http://localhost/api/admin/data-health/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobType: "FULL" }),
      })
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { summary: { status: string } };
    expect(body.summary.status).toBe("SUCCESS");
    expect(mockTriggerManualMarketSync).toHaveBeenCalledWith(
      ADMIN_ID,
      { jobType: "FULL" },
      expect.any(String)
    );
  });

  it("generates cryptographically random invite codes matching auth SHA-256 hash format", () => {
    const first = generateSecureInviteCode();
    const second = generateSecureInviteCode();
    expect(first.plaintextCode).not.toBe(second.plaintextCode);
    expect(first.plaintextCode).toMatch(/^INV-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    expect(first.codeHash).toBe(
      hashInviteCode(normalizeInviteCode(first.plaintextCode))
    );
    expect(first.codePrefix).toBe(first.plaintextCode.slice(0, 8));
  });

  it("validates UUID params and rejects malformed user ID with 400", async () => {
    mockRequireAdmin.mockResolvedValue(adminSession);
    const res = await patchUser(
      new Request(`http://localhost/api/admin/users/not-a-uuid`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tier: "PRO" }),
      }),
      { params: Promise.resolve({ id: "not-a-uuid" }) }
    );
    expect(res.status).toBe(400);
    expect(mockUpdateAdminUser).not.toHaveBeenCalled();
    expect(USER_ID).toBeTruthy();
    expect(deleteInstrument).toBeDefined();
  });

  it("returns 400 INVALID_JSON application/problem+json on malformed JSON across admin mutation endpoints (DEF-5)", async () => {
    mockRequireAdmin.mockResolvedValue(adminSession);

    const malformedInit = (method: "POST" | "PATCH"): RequestInit => ({
      method,
      headers: { "Content-Type": "application/json" },
      body: "{bad",
    });

    const responses = await Promise.all([
      patchUser(
        new Request(
          `http://localhost/api/admin/users/${USER_ID}`,
          malformedInit("PATCH")
        ),
        { params: Promise.resolve({ id: USER_ID }) }
      ),
      postInstrument(
        new Request(
          "http://localhost/api/admin/instruments",
          malformedInit("POST")
        )
      ),
      patchInstrument(
        new Request(
          `http://localhost/api/admin/instruments/${INVITE_ID}`,
          malformedInit("PATCH")
        ),
        { params: Promise.resolve({ id: INVITE_ID }) }
      ),
      postInvite(
        new Request(
          "http://localhost/api/admin/invites",
          malformedInit("POST")
        )
      ),
      postManualSync(
        new Request(
          "http://localhost/api/admin/data-health/sync",
          malformedInit("POST")
        )
      ),
    ]);

    for (const res of responses) {
      expect(res.status).toBe(400);
      expect(res.headers.get("content-type")).toContain(
        "application/problem+json"
      );
      const body = (await res.json()) as { status: number; code: string };
      expect(body.status).toBe(400);
      expect(body.code).toBe("INVALID_JSON");
    }

    expect(mockUpdateAdminUser).not.toHaveBeenCalled();
    expect(mockCreateAdminInstrument).not.toHaveBeenCalled();
    expect(mockUpdateAdminInstrument).not.toHaveBeenCalled();
    expect(mockCreateAdminInvite).not.toHaveBeenCalled();
    expect(mockTriggerManualMarketSync).not.toHaveBeenCalled();
  });

  it("still accepts empty body defaults on POST /api/admin/invites and POST /api/admin/data-health/sync", async () => {
    mockRequireAdmin.mockResolvedValue(adminSession);
    mockCreateAdminInvite.mockResolvedValue({
      plaintextCode: "INV-ABCD-EFGH-2345",
      invite: {
        id: INVITE_ID,
        codePrefix: "INV-ABCD",
        maxUses: 1,
        usedCount: 0,
        status: "ACTIVE",
        expiresAt: null,
        revokedAt: null,
        consumedAt: null,
        note: null,
        createdAt: new Date().toISOString(),
      },
    });
    mockTriggerManualMarketSync.mockResolvedValue({
      jobId: "55555555-5555-4555-8555-555555555555",
      jobType: "FULL",
      status: "SUCCESS",
      activeInstrumentCount: 5,
      fetchedQuotesCount: 5,
      failedQuotesCount: 0,
      fetchedFxCount: 7,
      failedFxCount: 0,
      failedTickers: [],
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
    });

    const inviteRes = await postInvite(
      new Request("http://localhost/api/admin/invites", { method: "POST" })
    );
    expect(inviteRes.status).toBe(201);
    expect(mockCreateAdminInvite).toHaveBeenCalledWith(
      ADMIN_ID,
      expect.objectContaining({ maxUses: 1 }),
      expect.any(String)
    );

    const syncRes = await postManualSync(
      new Request("http://localhost/api/admin/data-health/sync", {
        method: "POST",
      })
    );
    expect(syncRes.status).toBe(200);
    expect(mockTriggerManualMarketSync).toHaveBeenCalledWith(
      ADMIN_ID,
      { jobType: "FULL" },
      expect.any(String)
    );
  });
});
