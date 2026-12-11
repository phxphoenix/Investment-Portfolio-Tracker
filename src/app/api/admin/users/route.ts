import { NextResponse } from "next/server";
import { AdminUserListQuerySchema } from "@/features/admin/contracts";
import { listAdminUsers } from "@/features/admin/server/admin-service";
import { createTraceId, handleRouteError } from "@/lib/api-error";
import { requireAdmin } from "@/lib/auth-guards";

export async function GET(request: Request) {
  const traceId = createTraceId(request);
  try {
    await requireAdmin(request.headers);
    const url = new URL(request.url);
    const query = AdminUserListQuerySchema.parse({
      q: url.searchParams.get("q") ?? undefined,
      status: url.searchParams.get("status") ?? undefined,
      tier: url.searchParams.get("tier") ?? undefined,
    });
    const items = await listAdminUsers(query);
    return NextResponse.json({ items });
  } catch (err) {
    return handleRouteError(err, {
      instance: "/api/admin/users",
      route: "GET /api/admin/users",
      traceId,
    });
  }
}
