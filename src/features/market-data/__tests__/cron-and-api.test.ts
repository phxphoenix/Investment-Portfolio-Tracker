import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { verifyCronAuthorization } from "@/features/market-data/cron-auth";
import { ApiError } from "@/lib/api-error";

vi.mock("@/features/market-data/sync-service", () => ({
  runMarketSync: vi.fn(async () => ({
    jobId: "job-1234",
    jobType: "FULL",
    status: "SUCCESS",
    activeInstrumentCount: 3,
    fetchedQuotesCount: 3,
    failedQuotesCount: 0,
    fetchedFxCount: 2,
    failedFxCount: 0,
    failedTickers: [],
    startedAt: "2026-12-11T18:00:00.000Z",
    finishedAt: "2026-12-11T18:00:02.000Z",
  })),
}));

vi.mock("@/lib/auth-guards", () => ({
  requireSession: vi.fn(async (hdrs?: Headers) => {
    if (hdrs?.get("x-test-auth") === "ok") {
      return {
        user: {
          id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          email: "investor@example.com",
          name: "Investor",
          role: "USER",
          tier: "FREE",
          status: "ACTIVE",
          baseCurrency: "PLN",
          privacyMode: false,
        },
        session: {
          id: "sess-1",
          token: "tok",
          expiresAt: new Date(Date.now() + 3600_000),
        },
      };
    }
    throw new ApiError({
      status: 401,
      code: "UNAUTHORIZED",
      title: "Authentication Required",
      detail: "Sign in to access this resource.",
    });
  }),
}));

vi.mock("@/features/market-data/fx-service", () => ({
  lookupFxRate: vi.fn(async (query: { currency: string; quote: string; date?: string }) => ({
    baseCurrency: query.currency,
    quoteCurrency: query.quote,
    rate: query.currency === query.quote ? "1.00000000" : "4.05120000",
    rateDate: "2026-12-11",
    requestedDate: query.date ?? "2026-12-11",
    source: query.currency === query.quote ? "identity" : "nbp_table_a",
    asOf: "2026-12-11T12:00:00.000Z",
    isFallbackDate: query.date === "2026-12-13",
    isStale: false,
  })),
}));

vi.mock("@/features/market-data/quotes-service", () => ({
  getLatestQuotes: vi.fn(async () => ({
    quotes: [
      {
        instrumentId: "11111111-1111-4111-8111-111111111111",
        ticker: "AAPL",
        mic: "XNAS",
        assetClass: "STOCK",
        price: "230.00000000",
        currency: "USD",
        previousClose: "225.00000000",
        changePct: "2.2222",
        asOf: "2026-12-11T17:50:00.000Z",
        source: "yahoo_finance",
        isStale: false,
        ageMinutes: 10,
        staleReason: null,
      },
    ],
    summary: {
      hasStaleQuotes: false,
      staleCount: 0,
      totalQuotes: 1,
      oldestAsOf: "2026-12-11T17:50:00.000Z",
      latestAsOf: "2026-12-11T17:50:00.000Z",
      equityStaleThresholdMinutes: 60,
      cryptoStaleThresholdMinutes: 30,
      fxStaleThresholdHours: 96,
    },
  })),
  getQuotesStatusSummary: vi.fn(async () => ({
    hasStaleQuotes: true,
    staleCount: 1,
    totalQuotes: 2,
    oldestAsOf: "2026-12-10T12:00:00.000Z",
    latestAsOf: "2026-12-11T17:50:00.000Z",
    equityStaleThresholdMinutes: 60,
    cryptoStaleThresholdMinutes: 30,
    fxStaleThresholdHours: 96,
  })),
}));

import {
  GET as cronGet,
  POST as cronPost,
} from "@/app/api/cron/market-sync/route";
import { GET as fxGet } from "@/app/api/fx/route";
import { GET as quotesGet } from "@/app/api/quotes/route";
import { GET as quotesStatusGet } from "@/app/api/quotes/status/route";

describe("CRON_SECRET constant-time authentication", () => {
  const validSecret = "super_secret_cron_token_at_least_32_chars_long";

  it("rejects missing, malformed, or wrong tokens with 401 ApiError", () => {
    expect(() => verifyCronAuthorization(null, validSecret)).toThrow(ApiError);
    expect(() =>
      verifyCronAuthorization("Basic abc", validSecret)
    ).toThrow(ApiError);
    expect(() =>
      verifyCronAuthorization("Bearer wrong-secret", validSecret)
    ).toThrow(ApiError);
    expect(() =>
      verifyCronAuthorization(`Bearer ${validSecret}`, "")
    ).toThrow(ApiError);
  });

  it("accepts exact matching Bearer CRON_SECRET", () => {
    expect(() =>
      verifyCronAuthorization(`Bearer ${validSecret}`, validSecret)
    ).not.toThrow();
  });
});

describe("/api/cron/market-sync route", () => {
  const originalCronSecret = process.env.CRON_SECRET;

  beforeEach(() => {
    process.env.CRON_SECRET = "test_cron_secret_at_least_32_characters_long";
  });

  afterEach(() => {
    if (originalCronSecret === undefined) {
      delete process.env.CRON_SECRET;
    } else {
      process.env.CRON_SECRET = originalCronSecret;
    }
  });

  it("returns 401 application/problem+json when Authorization header is missing or invalid", async () => {
    const req = new Request("http://localhost:3000/api/cron/market-sync", {
      method: "POST",
      headers: { Authorization: "Bearer invalid_token" },
    });

    const res = await cronPost(req);
    expect(res.status).toBe(401);
    expect(res.headers.get("Content-Type")).toContain("application/problem+json");
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe("UNAUTHORIZED");
  });

  it("returns 200 with sync summary for valid Bearer CRON_SECRET on POST and GET", async () => {
    const postReq = new Request("http://localhost:3000/api/cron/market-sync", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.CRON_SECRET}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ jobType: "FULL" }),
    });

    const postRes = await cronPost(postReq);
    expect(postRes.status).toBe(200);
    const postBody = (await postRes.json()) as { status: string; fetchedQuotesCount: number };
    expect(postBody.status).toBe("SUCCESS");
    expect(postBody.fetchedQuotesCount).toBe(3);

    const getReq = new Request("http://localhost:3000/api/cron/market-sync", {
      method: "GET",
      headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
    });
    const getRes = await cronGet(getReq);
    expect(getRes.status).toBe(200);
  });
});

describe("/api/fx and /api/quotes routes", () => {
  it("GET /api/fx rejects unauthenticated requests with 401", async () => {
    const req = new Request("http://localhost:3000/api/fx?currency=USD");
    const res = await fxGet(req);
    expect(res.status).toBe(401);
  });

  it("GET /api/fx returns normalized FX rate for authenticated session", async () => {
    const req = new Request(
      "http://localhost:3000/api/fx?currency=USD&date=2026-12-13",
      { headers: { "x-test-auth": "ok" } }
    );
    const res = await fxGet(req);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { rate: string; isFallbackDate: boolean };
    expect(body.rate).toBe("4.05120000");
    expect(body.isFallbackDate).toBe(true);
  });

  it("GET /api/quotes rejects unauthenticated requests with 401 and returns quotes when authenticated", async () => {
    const unauthRes = await quotesGet(
      new Request("http://localhost:3000/api/quotes")
    );
    expect(unauthRes.status).toBe(401);

    const authRes = await quotesGet(
      new Request(
        "http://localhost:3000/api/quotes?instrumentIds=11111111-1111-4111-8111-111111111111",
        { headers: { "x-test-auth": "ok" } }
      )
    );
    expect(authRes.status).toBe(200);
    const body = (await authRes.json()) as {
      quotes: Array<{ ticker: string; isStale: boolean }>;
    };
    expect(body.quotes).toHaveLength(1);
    expect(body.quotes[0]?.ticker).toBe("AAPL");
    expect(body.quotes[0]?.isStale).toBe(false);
  });

  it("GET /api/quotes/status returns staleness summary for authenticated session", async () => {
    const res = await quotesStatusGet(
      new Request("http://localhost:3000/api/quotes/status", {
        headers: { "x-test-auth": "ok" },
      })
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { hasStaleQuotes: boolean; staleCount: number };
    expect(body.hasStaleQuotes).toBe(true);
    expect(body.staleCount).toBe(1);
  });
});
