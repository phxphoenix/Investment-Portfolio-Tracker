import { ApiError } from "@/lib/api-error";
import {
  assertSelfTenantAccess,
  type AuthenticatedSession,
} from "@/lib/auth-guards";

export async function parseJsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new ApiError({
      status: 400,
      code: "INVALID_JSON",
      title: "Invalid JSON Payload",
      detail: "Request body must be valid JSON.",
    });
  }
}

export function assertNoBodyUserIdSpoofing(
  session: AuthenticatedSession,
  rawBody: unknown
): void {
  if (
    rawBody !== null &&
    typeof rawBody === "object" &&
    "userId" in rawBody &&
    typeof (rawBody as Record<string, unknown>).userId === "string"
  ) {
    assertSelfTenantAccess(
      session,
      (rawBody as Record<string, unknown>).userId as string
    );
  }
}

export function assertTenantQueryAccess(
  session: AuthenticatedSession,
  request: Request
): void {
  const { searchParams } = new URL(request.url);
  const requestedUserId =
    searchParams.get("userId") ?? request.headers.get("x-impersonate-user-id");
  assertSelfTenantAccess(session, requestedUserId);
}

export function searchParamsToRecord(url: string): Record<string, string> {
  const { searchParams } = new URL(url);
  const record: Record<string, string> = {};
  for (const [key, value] of searchParams.entries()) {
    record[key] = value;
  }
  return record;
}
