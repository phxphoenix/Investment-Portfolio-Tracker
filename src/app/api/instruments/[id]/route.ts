import { NextResponse } from "next/server";
import { withTenantTransaction } from "@/db/client";
import { getEffectiveInstrumentById } from "@/features/taxonomy/server/repository";
import { ApiError, createTraceId, handleRouteError } from "@/lib/api-error";
import { requireSession } from "@/lib/auth-guards";
import { UuidSchema } from "@/lib/contracts/common";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const traceId = createTraceId(request);
  const { id } = await context.params;
  try {
    const session = await requireSession(request.headers);
    const instrumentId = UuidSchema.parse(id);

    const item = await withTenantTransaction(session.user.id, (db) =>
      getEffectiveInstrumentById(db, session.user.id, instrumentId)
    );

    if (!item) {
      throw new ApiError({
        status: 404,
        code: "INSTRUMENT_NOT_FOUND",
        title: "Instrument Not Found",
        detail: "The specified instrument does not exist in the global catalog.",
      });
    }

    return NextResponse.json({
      ok: true,
      data: item,
    });
  } catch (err) {
    return handleRouteError(err, {
      instance: `/api/instruments/${id}`,
      traceId,
      route: "GET /api/instruments/[id]",
    });
  }
}
