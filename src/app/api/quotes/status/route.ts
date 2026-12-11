import { NextResponse } from "next/server";
import { getQuotesStatusSummary } from "@/features/market-data/quotes-service";
import { createTraceId, handleRouteError } from "@/lib/api-error";
import { requireSession } from "@/lib/auth-guards";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<NextResponse> {
  const traceId = createTraceId(request);
  try {
    const session = await requireSession(request.headers);
    const summary = await getQuotesStatusSummary(session.user.id);
    return NextResponse.json(summary, {
      status: 200,
      headers: { "x-trace-id": traceId },
    });
  } catch (err) {
    return handleRouteError(err, {
      instance: "/api/quotes/status",
      route: "/api/quotes/status",
      traceId,
    });
  }
}
