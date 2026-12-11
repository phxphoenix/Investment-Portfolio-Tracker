import { NextResponse } from "next/server";
import {
  AdminIdParamSchema,
  AdminInstrumentUpdateSchema,
} from "@/features/admin/contracts";
import {
  deleteAdminInstrument,
  updateAdminInstrument,
} from "@/features/admin/server/admin-service";
import { parseJsonBody } from "@/features/admin/server/http";
import { createTraceId, handleRouteError } from "@/lib/api-error";
import { requireAdmin } from "@/lib/auth-guards";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function PATCH(request: Request, context: RouteContext) {
  const traceId = createTraceId(request);
  try {
    const session = await requireAdmin(request.headers);
    const { id } = AdminIdParamSchema.parse(await context.params);
    const body = await parseJsonBody(request);
    const input = AdminInstrumentUpdateSchema.parse(body);
    const updated = await updateAdminInstrument(
      session.user.id,
      id,
      input,
      traceId
    );
    return NextResponse.json({ item: updated });
  } catch (err) {
    return handleRouteError(err, {
      instance: "/api/admin/instruments/[id]",
      route: "PATCH /api/admin/instruments/[id]",
      traceId,
    });
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  const traceId = createTraceId(request);
  try {
    const session = await requireAdmin(request.headers);
    const { id } = AdminIdParamSchema.parse(await context.params);
    const deleted = await deleteAdminInstrument(session.user.id, id, traceId);
    return NextResponse.json({ deleted });
  } catch (err) {
    return handleRouteError(err, {
      instance: "/api/admin/instruments/[id]",
      route: "DELETE /api/admin/instruments/[id]",
      traceId,
    });
  }
}
