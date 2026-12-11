import { NextResponse } from "next/server";
import { AdminAuditLogQuerySchema } from "@/features/admin/contracts";
import { listAdminAuditLogs } from "@/features/admin/server/admin-service";
import { createTraceId, handleRouteError } from "@/lib/api-error";
import { requireAdmin } from "@/lib/auth-guards";

export async function GET(request: Request) {
  const traceId = createTraceId(request);
  try {
    await requireAdmin(request.headers);
    const url = new URL(request.url);
    const query = AdminAuditLogQuerySchema.parse({
      action: url.searchParams.get("action") ?? undefined,
      targetType: url.searchParams.get("targetType") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
      offset: url.searchParams.get("offset") ?? undefined,
    });
    const page = await listAdminAuditLogs(query);
    return NextResponse.json(page);
  } catch (err) {
    return handleRouteError(err, {
      instance: "/api/admin/audit-logs",
      route: "GET /api/admin/audit-logs",
      traceId,
    });
  }
}
