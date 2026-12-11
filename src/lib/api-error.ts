import { NextResponse } from "next/server";
import { ZodError } from "zod";
import type {
  ProblemDetails,
  ProblemFieldError,
} from "@/lib/contracts/common";
import { logger } from "@/lib/logger";

export interface ApiErrorOptions {
  status: number;
  code: string;
  title: string;
  detail: string;
  type?: string;
  errors?: ProblemFieldError[];
}

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly title: string;
  public readonly detail: string;
  public readonly type: string;
  public readonly errors?: ProblemFieldError[];

  constructor(options: ApiErrorOptions) {
    super(options.detail);
    this.name = "ApiError";
    this.status = options.status;
    this.code = options.code;
    this.title = options.title;
    this.detail = options.detail;
    this.type = options.type ?? `urn:portfolio:error:${options.code}`;
    this.errors = options.errors;
  }
}

export function createTraceId(request?: Request): string {
  const existing = request?.headers.get("x-request-id")?.trim();
  if (existing && /^[a-zA-Z0-9._-]{8,64}$/.test(existing)) {
    return existing;
  }
  return crypto.randomUUID();
}

export function problemResponse(
  error: ApiError,
  opts?: { instance?: string; traceId?: string }
): NextResponse<ProblemDetails> {
  const traceId = opts?.traceId ?? createTraceId();
  const body: ProblemDetails = {
    type: error.type,
    title: error.title,
    status: error.status,
    detail: error.detail,
    ...(opts?.instance ? { instance: opts.instance } : {}),
    traceId,
    code: error.code,
    ...(error.errors && error.errors.length > 0 ? { errors: error.errors } : {}),
  };

  return NextResponse.json(body, {
    status: error.status,
    headers: {
      "Content-Type": "application/problem+json",
      "x-trace-id": traceId,
    },
  });
}

function getPgCode(err: unknown): string | null {
  if (typeof err === "object" && err !== null && "code" in err) {
    const code = (err as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  return null;
}

export function handleRouteError(
  err: unknown,
  opts?: { instance?: string; traceId?: string; route?: string }
): NextResponse<ProblemDetails> {
  const traceId = opts?.traceId ?? createTraceId();

  if (err instanceof ApiError) {
    return problemResponse(err, { instance: opts?.instance, traceId });
  }

  if (err instanceof ZodError) {
    const fieldErrors: ProblemFieldError[] = err.issues.map((issue) => ({
      pointer: `/${issue.path.join("/")}`,
      code: issue.code.toUpperCase(),
      message: issue.message,
    }));
    return problemResponse(
      new ApiError({
        status: 400,
        code: "VALIDATION_ERROR",
        title: "Validation Failed",
        detail: "One or more request fields failed validation.",
        errors: fieldErrors,
      }),
      { instance: opts?.instance, traceId }
    );
  }

  if (err instanceof SyntaxError) {
    return problemResponse(
      new ApiError({
        status: 400,
        code: "INVALID_JSON",
        title: "Invalid JSON payload",
        detail: "Request body must be valid JSON.",
      }),
      { instance: opts?.instance, traceId }
    );
  }

  const pgCode = getPgCode(err);
  if (pgCode === "42501") {
    return problemResponse(
      new ApiError({
        status: 403,
        code: "FORBIDDEN",
        title: "Forbidden",
        detail: "Access denied by security policy.",
      }),
      { instance: opts?.instance, traceId }
    );
  }
  if (pgCode === "23505") {
    return problemResponse(
      new ApiError({
        status: 409,
        code: "CONFLICT",
        title: "Conflict",
        detail: "A conflicting record already exists.",
      }),
      { instance: opts?.instance, traceId }
    );
  }
  if (pgCode === "23503") {
    return problemResponse(
      new ApiError({
        status: 422,
        code: "REFERENCE_VIOLATION",
        title: "Invalid Reference",
        detail: "Referenced resource does not exist or belongs to another scope.",
      }),
      { instance: opts?.instance, traceId }
    );
  }
  if (pgCode === "23514") {
    return problemResponse(
      new ApiError({
        status: 422,
        code: "CONSTRAINT_VIOLATION",
        title: "Constraint Violation",
        detail: "Input violates data integrity rules.",
      }),
      { instance: opts?.instance, traceId }
    );
  }
  if (pgCode === "22P02") {
    return problemResponse(
      new ApiError({
        status: 400,
        code: "INVALID_IDENTIFIER",
        title: "Invalid Identifier",
        detail: "Malformed identifier format.",
      }),
      { instance: opts?.instance, traceId }
    );
  }

  logger.error("unhandled_route_error", {
    correlationId: traceId,
    route: opts?.route ?? opts?.instance,
    error: err instanceof Error ? err : { message: String(err) },
  });

  return problemResponse(
    new ApiError({
      status: 500,
      code: "INTERNAL_ERROR",
      title: "Internal Server Error",
      detail: "An unexpected internal error occurred.",
    }),
    { instance: opts?.instance, traceId }
  );
}
