import { NextResponse } from "next/server";
import { withTenantTransaction } from "@/db/client";
import { SetInstrumentTagsSchema } from "@/features/taxonomy/contracts";
import { setInstrumentTags } from "@/features/taxonomy/server/repository";
import { createTraceId, handleRouteError } from "@/lib/api-error";
import { requireSession } from "@/lib/auth-guards";
import { UuidSchema } from "@/lib/contracts/common";

export const dynamic = "force-dynamic";

export async function PUT(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const traceId = createTraceId(request);
  const { id } = await context.params;
  try {
    const session = await requireSession(request.headers);
    const instrumentId = UuidSchema.parse(id);
    const rawBody = await request.json().catch(() => null);
    const input = SetInstrumentTagsSchema.parse(rawBody);

    const updated = await withTenantTransaction(session.user.id, (db) =>
      setInstrumentTags(db, session.user.id, instrumentId, input.tagIds)
    );

    return NextResponse.json({
      ok: true,
      data: updated,
    });
  } catch (err) {
    return handleRouteError(err, {
      instance: `/api/instruments/${id}/tags`,
      traceId,
      route: "PUT /api/instruments/[id]/tags",
    });
  }
}
