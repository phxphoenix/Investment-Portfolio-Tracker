import { NextResponse } from "next/server";
import { AdminIdParamSchema } from "@/features/admin/contracts";
import { revokeAdminInvite } from "@/features/admin/server/admin-service";
import { createTraceId, handleRouteError } from "@/lib/api-error";
import { requireAdmin } from "@/lib/auth-guards";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function DELETE(request: Request, context: RouteContext) {
  const traceId = createTraceId(request);
  try {
    const session = await requireAdmin(request.headers);
    const { id } = AdminIdParamSchema.parse(await context.params);
    const revoked = await revokeAdminInvite(session.user.id, id, traceId);
    return NextResponse.json({ item: revoked });
  } catch (err) {
    return handleRouteError(err, {
      instance: "/api/admin/invites/[id]",
      route: "DELETE /api/admin/invites/[id]",
      traceId,
    });
  }
}
