import { NextResponse } from "next/server";
import { AdminManualSyncSchema } from "@/features/admin/contracts";
import { triggerManualMarketSync } from "@/features/admin/server/admin-service";
import { createTraceId, handleRouteError } from "@/lib/api-error";
import { requireAdmin } from "@/lib/auth-guards";

export async function POST(request: Request) {
  const traceId = createTraceId(request);
  try {
    const session = await requireAdmin(request.headers);
    let rawBody: unknown = {};
    const contentType = request.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      const text = await request.text();
      if (text.trim().length > 0) {
        rawBody = JSON.parse(text);
      }
    }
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
