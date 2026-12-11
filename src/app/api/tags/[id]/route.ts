import { NextResponse } from "next/server";
import { withTenantTransaction } from "@/db/client";
import { UpdateTagSchema } from "@/features/taxonomy/contracts";
import {
  deleteUserTag,
  updateUserTag,
} from "@/features/taxonomy/server/repository";
import { createTraceId, handleRouteError } from "@/lib/api-error";
import { requireSession } from "@/lib/auth-guards";
import { UuidSchema } from "@/lib/contracts/common";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const traceId = createTraceId(request);
  const { id } = await context.params;
  try {
    const session = await requireSession(request.headers);
    const tagId = UuidSchema.parse(id);
    const rawBody = await request.json().catch(() => null);
    const input = UpdateTagSchema.parse(rawBody);

    const updated = await withTenantTransaction(session.user.id, (db) =>
      updateUserTag(db, session.user.id, tagId, input)
    );

    return NextResponse.json({
      ok: true,
      data: updated,
    });
  } catch (err) {
    return handleRouteError(err, {
      instance: `/api/tags/${id}`,
      traceId,
      route: "PATCH /api/tags/[id]",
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
    const tagId = UuidSchema.parse(id);

    const deleted = await withTenantTransaction(session.user.id, (db) =>
      deleteUserTag(db, session.user.id, tagId)
    );

    return NextResponse.json({
      ok: true,
      data: deleted,
    });
  } catch (err) {
    return handleRouteError(err, {
      instance: `/api/tags/${id}`,
      traceId,
      route: "DELETE /api/tags/[id]",
    });
  }
}
