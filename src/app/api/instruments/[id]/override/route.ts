import { NextResponse } from "next/server";
import { withTenantTransaction } from "@/db/client";
import { UpsertOverrideSchema } from "@/features/taxonomy/contracts";
import {
  deleteInstrumentOverride,
  upsertInstrumentOverride,
} from "@/features/taxonomy/server/repository";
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
    const input = UpsertOverrideSchema.parse(rawBody);

    const updated = await withTenantTransaction(session.user.id, (db) =>
      upsertInstrumentOverride(db, session.user.id, instrumentId, input)
    );

    return NextResponse.json({
      ok: true,
      data: updated,
    });
  } catch (err) {
    return handleRouteError(err, {
      instance: `/api/instruments/${id}/override`,
      traceId,
      route: "PUT /api/instruments/[id]/override",
    });
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const traceId = createTraceId(request);
  const { id } = await context.params;
  try {
    const session = await requireSession(request.headers);
    const instrumentId = UuidSchema.parse(id);

    const reset = await withTenantTransaction(session.user.id, (db) =>
      deleteInstrumentOverride(db, session.user.id, instrumentId)
    );

    return NextResponse.json({
      ok: true,
      data: reset,
    });
  } catch (err) {
    return handleRouteError(err, {
      instance: `/api/instruments/${id}/override`,
      traceId,
      route: "DELETE /api/instruments/[id]/override",
    });
  }
}
