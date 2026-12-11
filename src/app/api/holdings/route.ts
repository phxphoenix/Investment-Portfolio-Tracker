import { NextResponse } from "next/server";
import {
  assertTenantQueryAccess,
  searchParamsToRecord,
} from "@/features/ledger/server/http";
import { getHoldings } from "@/features/ledger/server/repository";
import { createTraceId, handleRouteError } from "@/lib/api-error";
import { requireSession } from "@/lib/auth-guards";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const traceId = createTraceId(request);
  try {
    const session = await requireSession(request.headers);
    assertTenantQueryAccess(session, request);

    const query = searchParamsToRecord(request.url);
    const summary = await getHoldings(session.user.id, query);
    return NextResponse.json({ ok: true, data: summary }, { status: 200 });
  } catch (err) {
    return handleRouteError(err, {
      instance: "/api/holdings",
      traceId,
      route: "GET /api/holdings",
    });
  }
}
