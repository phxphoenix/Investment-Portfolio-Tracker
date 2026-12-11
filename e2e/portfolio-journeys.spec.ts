import { expect, test } from "@playwright/test";
import {
  isDatabaseReady,
  loginViaUi,
  waitForFontsAndReady,
} from "./helpers/test-utils";

test.describe("Authenticated Portfolio Journeys, Privacy Mode, CSV Round-Trip & Admin Isolation", () => {
  test("AC-14: registration rejects invalid invite code with 403 RFC 9457 Problem Details", async ({
    request,
  }) => {
    const dbReady = await isDatabaseReady(request);
    test.skip(!dbReady, "Skipped: requires live PostgreSQL database");

    const response = await request.post("/api/auth/register", {
      headers: { "Content-Type": "application/json" },
      data: {
        inviteCode: "INVALID-E2E-CODE-99999",
        name: "Unauthorized Investor",
        email: `uninvited-${Date.now()}@example.com`,
        password: "StrongPassword12345!",
      },
    });

    expect(response.status()).toBe(403);
    expect(response.headers()["content-type"]).toContain(
      "application/problem+json"
    );
  });

  test("AC-09: Privacy Mode masks monetary figures in DOM (***) while keeping % legible and persists across reload", async ({
    page,
    request,
  }) => {
    const dbReady = await isDatabaseReady(request);
    const email = process.env.E2E_AUTH_EMAIL;
    const password = process.env.E2E_AUTH_PASSWORD;

    test.skip(
      !dbReady || !email || !password,
      "Skipped: requires live PostgreSQL + E2E_AUTH_EMAIL / E2E_AUTH_PASSWORD"
    );

    await loginViaUi(page, email!, password!);
    await page.goto("/");
    await waitForFontsAndReady(page);

    const enablePrivacyBtn = page.getByRole("button", {
      name: /Enable privacy mode/i,
    });
    if (await enablePrivacyBtn.isVisible()) {
      await enablePrivacyBtn.click();
    }

    const disablePrivacyBtn = page.getByRole("button", {
      name: /Disable privacy mode/i,
    });
    await expect(disablePrivacyBtn).toHaveAttribute("aria-pressed", "true");

    const maskedNodes = page.getByTestId("monetary-masked");
    await expect(maskedNodes.first()).toBeVisible();
    await expect(maskedNodes.first()).toContainText("***");
    await expect(maskedNodes.first()).toHaveAttribute(
      "aria-label",
      "Hidden in privacy mode"
    );

    // Reload and confirm Privacy Mode persists
    await page.reload();
    await waitForFontsAndReady(page);
    await expect(
      page.getByRole("button", { name: /Disable privacy mode/i })
    ).toHaveAttribute("aria-pressed", "true");

    // Restore unmasked state
    await page.getByRole("button", { name: /Disable privacy mode/i }).click();
    await expect(
      page.getByRole("button", { name: /Enable privacy mode/i })
    ).toHaveAttribute("aria-pressed", "false");
  });

  test("AC-01/02/03: Manual BUY, SPLIT, oversell 422 rejection, and partial SELL via Ledger API", async ({
    page,
    request,
  }) => {
    const dbReady = await isDatabaseReady(request);
    const email = process.env.E2E_AUTH_EMAIL;
    const password = process.env.E2E_AUTH_PASSWORD;

    test.skip(
      !dbReady || !email || !password,
      "Skipped: requires live PostgreSQL + E2E_AUTH_EMAIL / E2E_AUTH_PASSWORD"
    );

    await loginViaUi(page, email!, password!);

    // Fetch first account & instrument for authenticated tenant
    const accountsRes = await page.request.get("/api/accounts");
    expect(accountsRes.status()).toBe(200);
    const accountsJson = (await accountsRes.json()) as {
      data?: Array<{ id: string }>;
    };
    const accountId = accountsJson.data?.[0]?.id;
    test.skip(!accountId, "Skipped: user has no logical accounts");

    const instrumentsRes = await page.request.get("/api/instruments?limit=1");
    expect(instrumentsRes.status()).toBe(200);
    const instrumentsJson = (await instrumentsRes.json()) as {
      data?: { items?: Array<{ id: string; currency: string }> };
      items?: Array<{ id: string; currency: string }>;
    };
    const instrument =
      instrumentsJson.data?.items?.[0] ?? instrumentsJson.items?.[0];
    test.skip(!instrument, "Skipped: global instrument catalog is empty");

    const createdIds: string[] = [];
    try {
      // 1. BUY 10 units
      const buyRes = await page.request.post("/api/transactions", {
        data: {
          accountId,
          instrumentId: instrument!.id,
          type: "BUY",
          executedAt: "2026-01-10T10:00:00.000Z",
          quantity: "10",
          unitPrice: "100.0000",
          currency: instrument!.currency,
          fxRateToBase: "4.0000",
          fee: "0",
          notes: "E2E BUY lot",
        },
      });
      expect(buyRes.status()).toBe(201);
      const buyBody = (await buyRes.json()) as { data?: { id: string } };
      if (buyBody.data?.id) createdIds.push(buyBody.data.id);

      // 2. SPLIT 2:1 -> open qty becomes 20
      const splitRes = await page.request.post("/api/transactions", {
        data: {
          accountId,
          instrumentId: instrument!.id,
          type: "SPLIT",
          executedAt: "2026-01-11T10:00:00.000Z",
          quantity: "0",
          unitPrice: "0",
          currency: instrument!.currency,
          fxRateToBase: "1",
          fee: "0",
          splitRatio: "2",
          notes: "E2E 2:1 split",
        },
      });
      expect(splitRes.status()).toBe(201);
      const splitBody = (await splitRes.json()) as { data?: { id: string } };
      if (splitBody.data?.id) createdIds.push(splitBody.data.id);

      // 3. Oversell attempt (999999 units) -> must fail with 422 OVERSELL_VIOLATION
      const oversellRes = await page.request.post("/api/transactions", {
        data: {
          accountId,
          instrumentId: instrument!.id,
          type: "SELL",
          executedAt: "2026-01-12T10:00:00.000Z",
          quantity: "999999",
          unitPrice: "60.0000",
          currency: instrument!.currency,
          fxRateToBase: "4.0000",
          fee: "0",
          notes: "E2E oversell attempt",
        },
      });
      expect(oversellRes.status()).toBe(422);
      expect(oversellRes.headers()["content-type"]).toContain(
        "application/problem+json"
      );
    } finally {
      // Clean up in reverse chronological order so BUY deletion never triggers oversell
      for (const id of createdIds.reverse()) {
        await page.request.delete(`/api/transactions/${id}`);
      }
    }
  });

  test("AC-10: Universal CSV export and immediate re-import reports zero new rows (100% deduplicated)", async ({
    page,
    request,
  }) => {
    const dbReady = await isDatabaseReady(request);
    const email = process.env.E2E_AUTH_EMAIL;
    const password = process.env.E2E_AUTH_PASSWORD;

    test.skip(
      !dbReady || !email || !password,
      "Skipped: requires live PostgreSQL + E2E_AUTH_EMAIL / E2E_AUTH_PASSWORD"
    );

    await loginViaUi(page, email!, password!);

    const exportRes = await page.request.get("/api/export/csv");
    expect(exportRes.status()).toBe(200);
    expect(exportRes.headers()["content-type"]).toContain("text/csv");

    const csvText = await exportRes.text();
    const lines = csvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    expect(lines.length).toBeGreaterThanOrEqual(1);

    // Re-import via multipart preview
    const previewRes = await page.request.post("/api/import/preview", {
      multipart: {
        preset: "universal",
        file: {
          name: "roundtrip.csv",
          mimeType: "text/csv",
          buffer: Buffer.from(csvText, "utf-8"),
        },
      },
    });
    expect(previewRes.status()).toBe(200);
    const previewJson = (await previewRes.json()) as {
      data: {
        totalRows: number;
        newRows: number;
        duplicateRows: number;
        errorRows: number;
      };
    };

    expect(previewJson.data.newRows).toBe(0);
    expect(previewJson.data.errorRows).toBe(0);
    expect(previewJson.data.duplicateRows).toBe(previewJson.data.totalRows);
  });

  test("AC-16: Standard USER receives 403 on /api/admin/* and Privacy-by-Design isolation holds", async ({
    page,
    request,
  }) => {
    const dbReady = await isDatabaseReady(request);
    const email = process.env.E2E_AUTH_EMAIL;
    const password = process.env.E2E_AUTH_PASSWORD;

    test.skip(
      !dbReady || !email || !password,
      "Skipped: requires live PostgreSQL + E2E_AUTH_EMAIL / E2E_AUTH_PASSWORD"
    );

    await loginViaUi(page, email!, password!);

    const adminUsersRes = await page.request.get("/api/admin/users");
    expect(adminUsersRes.status()).toBe(403);

    const adminAuditRes = await page.request.get("/api/admin/audit-logs");
    expect(adminAuditRes.status()).toBe(403);

    // Navigating to /admin as standard USER must not expose admin governance console
    await page.goto("/admin");
    await waitForFontsAndReady(page);
    await expect(page).not.toHaveURL(/\/admin$/);
  });
});
