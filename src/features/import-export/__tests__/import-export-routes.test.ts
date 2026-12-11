import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-error";
import type { AuthenticatedSession } from "@/lib/auth-guards";

const mockRequireSession = vi.fn();
const mockExportTransactionsCsv = vi.fn();
const mockPreviewImport = vi.fn();
const mockCommitImport = vi.fn();

vi.mock("@/lib/auth-guards", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth-guards")>();
  return {
    ...actual,
    requireSession: (...args: unknown[]) => mockRequireSession(...args),
  };
});

vi.mock("@/features/import-export/server/export-service", () => ({
  exportTransactionsCsv: (...args: unknown[]) =>
    mockExportTransactionsCsv(...args),
}));

vi.mock("@/features/import-export/server/import-service", () => ({
  previewImport: (...args: unknown[]) => mockPreviewImport(...args),
  commitImport: (...args: unknown[]) => mockCommitImport(...args),
}));

import { GET as exportCsvRoute } from "@/app/api/export/csv/route";
import { GET as exportTransactionsRoute } from "@/app/api/export/transactions/route";
import { POST as commitImportRoute } from "@/app/api/import/commit/route";
import { POST as previewImportRoute } from "@/app/api/import/preview/route";

const USER_SESSION: AuthenticatedSession = {
  user: {
    id: "11111111-1111-4111-8111-111111111111",
    email: "alice@example.com",
    name: "Alice",
    role: "USER",
    tier: "FREE",
    status: "ACTIVE",
    baseCurrency: "PLN",
    privacyMode: false,
  },
  session: {
    id: "sess-1",
    token: "tok-1",
    expiresAt: new Date(Date.now() + 60_000),
  },
};

const OTHER_USER_ID = "22222222-2222-4222-8222-222222222222";

describe("Import & Export Route Handlers Security & Headers (AC-10, AC-11, AC-15, AC-16)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.CSV_IMPORT_ENABLED;
  });

  it("rejects unauthenticated requests with RFC 9457 401", async () => {
    mockRequireSession.mockRejectedValue(
      new ApiError({
        status: 401,
        code: "UNAUTHORIZED",
        title: "Authentication Required",
        detail: "Sign in to access this resource.",
      })
    );

    const previewRes = await previewImportRoute(
      new Request("http://localhost:3000/api/import/preview", { method: "POST" })
    );
    expect(previewRes.status).toBe(401);
    expect(previewRes.headers.get("Content-Type")).toContain(
      "application/problem+json"
    );

    const exportRes = await exportCsvRoute(
      new Request("http://localhost:3000/api/export/csv")
    );
    expect(exportRes.status).toBe(401);
  });

  it("denies cross-tenant userId query/header/body spoofing with 403 TENANT_ACCESS_FORBIDDEN", async () => {
    mockRequireSession.mockResolvedValue({
      ...USER_SESSION,
      user: { ...USER_SESSION.user, role: "ADMIN" },
    });

    const expRes = await exportTransactionsRoute(
      new Request(
        `http://localhost:3000/api/export/transactions?userId=${OTHER_USER_ID}`
      )
    );
    expect(expRes.status).toBe(403);
    expect((await expRes.json()).code).toBe("TENANT_ACCESS_FORBIDDEN");

    const commitRes = await commitImportRoute(
      new Request("http://localhost:3000/api/import/commit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: OTHER_USER_ID, items: [] }),
      })
    );
    expect(commitRes.status).toBe(403);
    expect((await commitRes.json()).code).toBe("TENANT_ACCESS_FORBIDDEN");
  });

  it("enforces CSV_IMPORT_ENABLED kill-switch with 503", async () => {
    process.env.CSV_IMPORT_ENABLED = "false";
    mockRequireSession.mockResolvedValue(USER_SESSION);

    const res = await previewImportRoute(
      new Request("http://localhost:3000/api/import/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ csvText: "a,b\n1,2" }),
      })
    );
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("CSV_IMPORT_DISABLED");
  });

  it("sets strict download & nosniff headers on GET /api/export/csv and GET /api/export/transactions", async () => {
    mockRequireSession.mockResolvedValue(USER_SESSION);
    mockExportTransactionsCsv.mockResolvedValue({
      csv: "executed_at,account_name\n",
      rowCount: 0,
    });

    const res1 = await exportCsvRoute(
      new Request("http://localhost:3000/api/export/csv")
    );
    expect(res1.status).toBe(200);
    expect(res1.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(res1.headers.get("Content-Disposition")).toBe(
      'attachment; filename="portfolio-transactions.csv"'
    );
    expect(res1.headers.get("X-Content-Type-Options")).toBe("nosniff");

    const res2 = await exportTransactionsRoute(
      new Request("http://localhost:3000/api/export/transactions")
    );
    expect(res2.status).toBe(200);
    expect(res2.headers.get("Content-Disposition")).toBe(
      'attachment; filename="portfolio-transactions.csv"'
    );
    expect(res2.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("rejects multipart upload > 5 MB with RFC 9457 413 PAYLOAD_TOO_LARGE", async () => {
    mockRequireSession.mockResolvedValue(USER_SESSION);

    const formData = new FormData();
    const bigFile = new File(["a"], "oversized.csv", { type: "text/csv" });
    Object.defineProperty(bigFile, "size", { value: 5 * 1024 * 1024 + 50 });
    formData.append("file", bigFile);

    const req = new Request("http://localhost:3000/api/import/preview", {
      method: "POST",
      headers: {
        "content-type": "multipart/form-data; boundary=---test",
        "content-length": String(5 * 1024 * 1024 + 100_000),
      },
    });
    const res = await previewImportRoute(req);
    expect(res.status).toBe(413);
    expect(res.headers.get("Content-Type")).toContain(
      "application/problem+json"
    );
    expect((await res.json()).code).toBe("PAYLOAD_TOO_LARGE");
  });
});
