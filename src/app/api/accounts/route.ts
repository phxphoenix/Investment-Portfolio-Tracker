import { NextResponse } from "next/server";
import {
  assertNoBodyUserIdSpoofing,
  assertTenantQueryAccess,
  parseJsonBody,
} from "@/features/ledger/server/http";
import {
  createAccount,
  listAccounts,
} from "@/features/ledger/server/repository";
import { createTraceId, handleRouteError } from "@/lib/api-error";
import { requireSession } from "@/lib/auth-guards";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const traceId = createTraceId(request);
  try {
    const session = await requireSession(request.headers);
    assertTenantQueryAccess(session, request);

    const items = await listAccounts(session.user.id);
    return NextResponse.json({ ok: true, data: { items } }, { status: 200 });
  } catch (err) {
    return handleRouteError(err, {
      instance: "/api/accounts",
      traceId,
      route: "GET /api/accounts",
    });
  }
}

export async function POST(request: Request) {
  const traceId = createTraceId(request);
  try {
    const session = await requireSession(request.headers);
    const body = await parseJsonBody(request);
    assertNoBodyUserIdSpoofing(session, body);

    const created = await createAccount(session.user.id, body);
    return NextResponse.json({ ok: true, data: created }, { status: 201 });
  } catch (err) {
    return handleRouteError(err, {
      instance: "/api/accounts",
      traceId,
      route: "POST /api/accounts",
    });
  }
}
