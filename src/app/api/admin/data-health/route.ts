import { NextResponse } from "next/server";
import { getDataHealthSummary } from "@/features/admin/server/admin-service";
import { createTraceId, handleRouteError } from "@/lib/api-error";
import { requireAdmin } from "@/lib/auth-guards";

export async function GET(request: Request) {
  const traceId = createTraceId(request);
  try {
    await requireAdmin(request.headers);
    const summary = await getDataHealthSummary();
    return NextResponse.json(summary);
  } catch (err) {
    return handleRouteError(err, {
      instance: "/api/admin/data-health",
      route: "GET /api/admin/data-health",
      traceId,
    });
  }
}
