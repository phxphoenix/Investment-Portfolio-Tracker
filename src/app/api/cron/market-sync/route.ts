import { NextResponse } from "next/server";
import { CronSyncRequestSchema } from "@/features/market-data/contracts";
import { verifyCronAuthorization } from "@/features/market-data/cron-auth";
import { runMarketSync } from "@/features/market-data/sync-service";
import { ApiError, createTraceId, handleRouteError } from "@/lib/api-error";
import { isFeatureEnabled } from "@/lib/env";

export const dynamic = "force-dynamic";

async function handleCronSync(request: Request): Promise<NextResponse> {
  const traceId = createTraceId(request);
  try {
    verifyCronAuthorization(request.headers.get("authorization"));

    if (!isFeatureEnabled("MARKET_SYNC_ENABLED")) {
      throw new ApiError({
        status: 503,
        code: "MARKET_SYNC_DISABLED",
        title: "Market Sync Disabled",
        detail: "Centralized market data sync is disabled by configuration.",
      });
    }

    const url = new URL(request.url);
    let rawJobType: unknown = url.searchParams.get("jobType") ?? undefined;

    if (request.method === "POST") {
      const contentType = request.headers.get("content-type") ?? "";
      if (contentType.includes("application/json")) {
        const text = await request.text();
        if (text.trim().length > 0) {
          let parsedBody: Record<string, unknown>;
          try {
            parsedBody = JSON.parse(text) as Record<string, unknown>;
          } catch {
            throw new ApiError({
              status: 400,
              code: "INVALID_JSON",
              title: "Invalid JSON Body",
              detail: "Request body must be valid JSON.",
            });
          }
          if (parsedBody.jobType !== undefined) {
            rawJobType = parsedBody.jobType;
          }
        }
      }
    }

    const { jobType } = CronSyncRequestSchema.parse({
      jobType: rawJobType,
    });

    const summary = await runMarketSync({
      jobType,
      triggeredBy: "cron",
    });

    return NextResponse.json(summary, {
      status: 200,
      headers: { "x-trace-id": traceId },
    });
  } catch (err) {
    return handleRouteError(err, {
      instance: "/api/cron/market-sync",
      route: "/api/cron/market-sync",
      traceId,
    });
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  return handleCronSync(request);
}

export async function GET(request: Request): Promise<NextResponse> {
  return handleCronSync(request);
}
