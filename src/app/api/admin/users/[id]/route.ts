import { NextResponse } from "next/server";
import {
  AdminIdParamSchema,
  AdminUserUpdateSchema,
} from "@/features/admin/contracts";
import { updateAdminUser } from "@/features/admin/server/admin-service";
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
    const input = AdminUserUpdateSchema.parse(body);
    const updated = await updateAdminUser(session.user.id, id, input, traceId);
    return NextResponse.json({ item: updated });
  } catch (err) {
    return handleRouteError(err, {
      instance: "/api/admin/users/[id]",
      route: "PATCH /api/admin/users/[id]",
      traceId,
    });
  }
}
