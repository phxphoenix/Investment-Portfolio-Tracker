import { NextResponse } from "next/server";
import { withTenantTransaction } from "@/db/client";
import { InstrumentQuerySchema } from "@/features/taxonomy/contracts";
import { listEffectiveInstruments } from "@/features/taxonomy/server/repository";
import { createTraceId, handleRouteError } from "@/lib/api-error";
import { assertSelfTenantAccess, requireSession } from "@/lib/auth-guards";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const traceId = createTraceId(request);
  try {
    const session = await requireSession(request.headers);
    const { searchParams } = new URL(request.url);
    assertSelfTenantAccess(session, searchParams.get("userId"));

    const query = InstrumentQuerySchema.parse({
      q: searchParams.get("q") ?? undefined,
      assetClass: searchParams.get("assetClass") ?? undefined,
      mic: searchParams.get("mic") ?? undefined,
      tagId: searchParams.get("tagId") ?? undefined,
      overriddenOnly: searchParams.get("overriddenOnly") ?? undefined,
      limit: searchParams.get("limit") ?? undefined,
    });

    const items = await withTenantTransaction(session.user.id, (db) =>
      listEffectiveInstruments(db, session.user.id, query)
    );

    return NextResponse.json({
      ok: true,
      data: {
        items,
        total: items.length,
      },
    });
  } catch (err) {
    return handleRouteError(err, {
      instance: "/api/instruments",
      traceId,
      route: "GET /api/instruments",
    });
  }
}
