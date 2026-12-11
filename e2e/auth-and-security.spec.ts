import { expect, test } from "@playwright/test";
import { isDatabaseReady, waitForFontsAndReady } from "./helpers/test-utils";

const PROTECTED_PAGES = [
  "/",
  "/dashboard",
  "/holdings",
  "/ledger",
  "/import-export",
  "/instruments",
  "/admin",
  "/settings/security",
] as const;

const UNAUTHENTICATED_API_ENDPOINTS = [
  { method: "GET" as const, path: "/api/transactions" },
  { method: "POST" as const, path: "/api/transactions" },
  { method: "GET" as const, path: "/api/holdings" },
  { method: "GET" as const, path: "/api/analytics" },
  { method: "GET" as const, path: "/api/analytics/summary" },
  { method: "GET" as const, path: "/api/accounts" },
  { method: "GET" as const, path: "/api/admin/users" },
  { method: "GET" as const, path: "/api/admin/audit-logs" },
  { method: "POST" as const, path: "/api/cron/market-sync" },
];

test.describe("Authentication Redirects, API 401 Boundaries & Security Headers", () => {
  test("GET /api/health returns structured status without leaking credentials", async ({
    request,
  }) => {
    const response = await request.get("/api/health");
    const status = response.status();
    const rawText = await response.text();

    if (process.env.E2E_DATABASE_READY === "true") {
      expect(status).toBe(200);
    } else {
      expect([200, 503]).toContain(status);
    }

    const body = JSON.parse(rawText) as {
      ok: boolean;
      db: string;
      version: string;
    };
    expect(typeof body.ok).toBe("boolean");
    expect(["up", "down"]).toContain(body.db);
    expect(body.version).toBe("0.1.0");
    expect(rawText).not.toMatch(/postgres(ql)?:\/\/|password|DATABASE_URL/i);
  });

  test("security headers (CSP, X-Frame-Options, nosniff, Referrer-Policy) are enforced on /login", async ({
    request,
  }) => {
    const response = await request.get("/login");
    expect(response.status()).toBe(200);

    const headers = response.headers();
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["x-powered-by"]).toBeUndefined();

    const csp = headers["content-security-policy"] ?? "";
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
  });

  for (const routePath of PROTECTED_PAGES) {
    test(`unauthenticated visit to ${routePath} redirects to /login`, async ({
      page,
    }) => {
      await page.goto(routePath);
      await waitForFontsAndReady(page);
      await expect(page).toHaveURL(/\/login$/);
      await expect(
        page.getByRole("button", { name: /Sign In to Portfolio/i })
      ).toBeVisible();
    });
  }

  for (const endpoint of UNAUTHENTICATED_API_ENDPOINTS) {
    test(`unauthenticated ${endpoint.method} ${endpoint.path} returns 401 RFC 9457 Problem Details`, async ({
      request,
    }) => {
      if (endpoint.path !== "/api/cron/market-sync") {
        const dbReady = await isDatabaseReady(request);
        test.skip(
          !dbReady,
          "Skipped: Better Auth session lookup requires live DATABASE_URL"
        );
      }

      const response =
        endpoint.method === "POST"
          ? await request.post(endpoint.path, {
              headers: { "Content-Type": "application/json" },
              data: {},
            })
          : await request.get(endpoint.path);

      expect(response.status()).toBe(401);
      expect(response.headers()["content-type"]).toContain(
        "application/problem+json"
      );

      const problem = (await response.json()) as {
        status: number;
        title: string;
        detail: string;
        code: string;
        traceId: string;
      };
      expect(problem.status).toBe(401);
      expect(typeof problem.title).toBe("string");
      expect(typeof problem.detail).toBe("string");
      expect(typeof problem.code).toBe("string");
      expect(typeof problem.traceId).toBe("string");
    });
  }

  test("POST /api/cron/market-sync rejects invalid Bearer token with 401", async ({
    request,
  }) => {
    const response = await request.post("/api/cron/market-sync", {
      headers: {
        Authorization: "Bearer invalid-cron-secret-value",
        "Content-Type": "application/json",
      },
      data: { jobType: "FULL" },
    });

    expect(response.status()).toBe(401);
    expect(response.headers()["content-type"]).toContain(
      "application/problem+json"
    );
  });

  test("client-side form validation on /login and /register surfaces accessible errors", async ({
    page,
  }) => {
    await page.goto("/login");
    await waitForFontsAndReady(page);

    await page.getByRole("button", { name: /Sign In to Portfolio/i }).click();
    await expect(page.getByText("Enter a valid email address.")).toBeVisible();
    await expect(page.getByText("Password is required.")).toBeVisible();

    await page.goto("/register");
    await waitForFontsAndReady(page);

    await page.getByLabel("Display Name").fill("A");
    await page.getByLabel("Email Address").fill("not-an-email");
    await page.getByLabel(/Password/i).fill("short");
    await page
      .getByRole("button", { name: /Create Account & Seed Starter Brokers/i })
      .click();

    await expect(
      page.getByText("Display name must be at least 2 characters.")
    ).toBeVisible();
    await expect(page.getByText("Enter a valid email address.")).toBeVisible();
    await expect(
      page.getByText("Password must be at least 12 characters.")
    ).toBeVisible();
  });
});
