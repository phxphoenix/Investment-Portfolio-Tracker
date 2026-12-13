import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ApiError, handleRouteError, problemResponse } from "@/lib/api-error";

describe("RFC 9457 api-error helper", () => {
  it("formats ApiError into application/problem+json response with traceId", async () => {
    const err = new ApiError({
      status: 422,
      code: "OVERSELL_VIOLATION",
      title: "Oversell Violation",
      detail: "Cannot sell 4.00 units when only 3.00 units are open.",
      errors: [
        {
          pointer: "/quantity",
          code: "EXCEEDS_OPEN_POSITION",
          message: "Exceeds held quantity",
        },
      ],
    });

    const res = problemResponse(err, {
      instance: "/api/transactions",
      traceId: "trace-123",
    });

    expect(res.status).toBe(422);
    expect(res.headers.get("content-type")).toContain("application/problem+json");
    const body = await res.json();
    expect(body).toEqual({
      type: "urn:portfolio:error:OVERSELL_VIOLATION",
      title: "Oversell Violation",
      status: 422,
      detail: "Cannot sell 4.00 units when only 3.00 units are open.",
      instance: "/api/transactions",
      traceId: "trace-123",
      code: "OVERSELL_VIOLATION",
      errors: [
        {
          pointer: "/quantity",
          code: "EXCEEDS_OPEN_POSITION",
          message: "Exceeds held quantity",
        },
      ],
    });
  });

  it("maps ZodError to 400 validation problem details with field pointers", async () => {
    const Schema = z.object({
      email: z.string().email(),
      quantity: z.string().min(1),
    });
    const parsed = Schema.safeParse({ email: "bad", quantity: "" });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;

    const res = handleRouteError(parsed.error, {
      instance: "/api/auth/register",
      traceId: "trace-zod",
    });

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe("VALIDATION_ERROR");
    expect(body.traceId).toBe("trace-zod");
    expect(Array.isArray(body.errors)).toBe(true);
    expect(body.errors.map((e: { pointer: string }) => e.pointer)).toContain(
      "/email"
    );
  });

  it("sanitizes PostgreSQL SQLSTATE errors and unexpected errors without leaking internals", async () => {
    const pgRlsErr = Object.assign(
      new Error('new row violates row-level security policy for table "accounts"'),
      { code: "42501" }
    );
    const res403 = handleRouteError(pgRlsErr, { traceId: "trace-rls" });
    expect(res403.status).toBe(403);
    const body403 = await res403.json();
    expect(body403.code).toBe("FORBIDDEN");
    expect(body403.detail).not.toContain("row-level security policy");

    const unknownErr = new Error(
      "connect ECONNREFUSED postgres://user:supersecret@10.0.0.5:5432/db"
    );
    const res500 = handleRouteError(unknownErr, { traceId: "trace-500" });
    expect(res500.status).toBe(500);
    const body500 = await res500.json();
    expect(body500.code).toBe("INTERNAL_ERROR");
    expect(JSON.stringify(body500)).not.toContain("supersecret");
    expect(JSON.stringify(body500)).not.toContain("10.0.0.5");
  });

  it("maps SyntaxError from malformed JSON bodies to 400 INVALID_JSON problem details", async () => {
    const syntaxErr = new SyntaxError(
      "Expected property name or '}' in JSON at position 1"
    );
    const res = handleRouteError(syntaxErr, {
      instance: "/api/admin/users/u-1",
      traceId: "trace-json",
    });

    expect(res.status).toBe(400);
    expect(res.headers.get("content-type")).toContain("application/problem+json");
    const body = await res.json();
    expect(body).toMatchObject({
      type: "urn:portfolio:error:INVALID_JSON",
      title: "Invalid JSON payload",
      status: 400,
      detail: "Request body must be valid JSON.",
      instance: "/api/admin/users/u-1",
      traceId: "trace-json",
      code: "INVALID_JSON",
    });
  });
});
