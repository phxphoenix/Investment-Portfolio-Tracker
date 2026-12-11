import { NextResponse } from "next/server";
import { QuotesQuerySchema } from "@/features/market-data/contracts";
import { getLatestQuotes } from "@/features/market-data/quotes-service";
import { createTraceId, handleRouteError } from "@/lib/api-error";
import { requireSession } from "@/lib/auth-guards";

export const dynamic = "force-dynamic";

function parseInstrumentIds(searchParams: URLSearchParams): string[] | undefined {
  const collected: string[] = [];
  const csvParam = searchParams.get("instrumentIds");
  if (csvParam && csvParam.trim().length > 0) {
    for (const part of csvParam.split(",")) {
      const trimmed = part.trim();
      if (trimmed.length > 0) collected.push(trimmed);
    }
  }
  for (const single of searchParams.getAll("instrumentId")) {
    const trimmed = single.trim();
    if (trimmed.length > 0) collected.push(trimmed);
  }
  return collected.length > 0 ? Array.from(new Set(collected)) : undefined;
}

export async function GET(request: Request): Promise<NextResponse> {
  const traceId = createTraceId(request);
  try {
    const session = await requireSession(request.headers);
    const url = new URL(request.url);
    const { instrumentIds } = QuotesQuerySchema.parse({
      instrumentIds: parseInstrumentIds(url.searchParams),
    });

    const data = await getLatestQuotes(session.user.id, instrumentIds);
    return NextResponse.json(data, {
      status: 200,
      headers: { "x-trace-id": traceId },
    });
  } catch (err) {
    return handleRouteError(err, {
      instance: "/api/quotes",
      route: "/api/quotes",
      traceId,
    });
  }
}
