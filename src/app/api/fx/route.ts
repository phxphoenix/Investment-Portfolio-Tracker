import { NextResponse } from "next/server";
import { FxRateQuerySchema } from "@/features/market-data/contracts";
import { lookupFxRate } from "@/features/market-data/fx-service";
import { createTraceId, handleRouteError } from "@/lib/api-error";
import { requireSession } from "@/lib/auth-guards";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<NextResponse> {
  const traceId = createTraceId(request);
  try {
    const session = await requireSession(request.headers);
    const url = new URL(request.url);

    const parsed = FxRateQuerySchema.parse({
      currency:
        url.searchParams.get("currency") ??
        url.searchParams.get("base") ??
        undefined,
      quote: url.searchParams.get("quote") ?? undefined,
      date: url.searchParams.get("date") ?? undefined,
    });

    const result = await lookupFxRate(parsed, session.user.id);
    return NextResponse.json(result, {
      status: 200,
      headers: { "x-trace-id": traceId },
    });
  } catch (err) {
    return handleRouteError(err, {
      instance: new URL(request.url).pathname,
      route: "/api/fx",
      traceId,
    });
  }
}
