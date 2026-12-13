import { NextResponse } from "next/server";
import {
  assertNoBodyUserIdSpoofing,
  assertTenantQueryAccess,
  parseJsonBody,
  searchParamsToRecord,
} from "@/features/ledger/server/http";
import {
  createTransaction,
  listTransactions,
} from "@/features/ledger/server/repository";
import { createTraceId, handleRouteError } from "@/lib/api-error";
import { requireSession } from "@/lib/auth-guards";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const traceId = createTraceId(request);
  try {
    const session = await requireSession(request.headers);
    assertTenantQueryAccess(session, request);

    const query = searchParamsToRecord(request.url);
    const result = await listTransactions(session.user.id, query);
    return NextResponse.json({ ok: true, data: result }, { status: 200 });
  } catch (err) {
    return handleRouteError(err, {
      instance: "/api/transactions",
      traceId,
      route: "GET /api/transactions",
    });
  }
}

export async function POST(request: Request) {
  const traceId = createTraceId(request);
  try {
    const session = await requireSession(request.headers);
    const body = await parseJsonBody(request);
    assertNoBodyUserIdSpoofing(session, body);

    const created = await createTransaction(session.user.id, body);
    return NextResponse.json({ ok: true, data: created }, { status: 201 });
  } catch (err) {
    return handleRouteError(err, {
      instance: "/api/transactions",
      traceId,
      route: "POST /api/transactions",
    });
  }
}
