import { NextResponse } from "next/server";
import { AdminManualSyncSchema } from "@/features/admin/contracts";
import { triggerManualMarketSync } from "@/features/admin/server/admin-service";
import { parseOptionalJsonBody } from "@/features/admin/server/http";
import { createTraceId, handleRouteError } from "@/lib/api-error";
import { requireAdmin } from "@/lib/auth-guards";

export async function POST(request: Request) {
  const traceId = createTraceId(request);
  try {
    const session = await requireAdmin(request.headers);
    const rawBody = await parseOptionalJsonBody(request);
    const input = AdminManualSyncSchema.parse(rawBody);
    const summary = await triggerManualMarketSync(
      session.user.id,
      input,
      traceId
    );
    return NextResponse.json({ summary });
  } catch (err) {
    return handleRouteError(err, {
      instance: "/api/admin/data-health/sync",
      route: "POST /api/admin/data-health/sync",
      traceId,
    });
  }
}
