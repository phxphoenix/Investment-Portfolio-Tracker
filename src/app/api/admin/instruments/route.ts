import { NextResponse } from "next/server";
import {
  AdminInstrumentCreateSchema,
  AdminInstrumentListQuerySchema,
} from "@/features/admin/contracts";
import {
  createAdminInstrument,
  listAdminInstruments,
} from "@/features/admin/server/admin-service";
import { parseJsonBody } from "@/features/admin/server/http";
import { createTraceId, handleRouteError } from "@/lib/api-error";
import { requireAdmin } from "@/lib/auth-guards";

export async function GET(request: Request) {
  const traceId = createTraceId(request);
  try {
    await requireAdmin(request.headers);
    const url = new URL(request.url);
    const query = AdminInstrumentListQuerySchema.parse({
      q: url.searchParams.get("q") ?? undefined,
      assetClass: url.searchParams.get("assetClass") ?? undefined,
      mic: url.searchParams.get("mic") ?? undefined,
      includeInactive: url.searchParams.get("includeInactive") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
    });
    const items = await listAdminInstruments(query);
    return NextResponse.json({ items });
  } catch (err) {
    return handleRouteError(err, {
      instance: "/api/admin/instruments",
      route: "GET /api/admin/instruments",
      traceId,
    });
  }
}

export async function POST(request: Request) {
  const traceId = createTraceId(request);
  try {
    const session = await requireAdmin(request.headers);
    const body = await parseJsonBody(request);
    const input = AdminInstrumentCreateSchema.parse(body);
    const created = await createAdminInstrument(
      session.user.id,
      input,
      traceId
    );
    return NextResponse.json({ item: created }, { status: 201 });
  } catch (err) {
    return handleRouteError(err, {
      instance: "/api/admin/instruments",
      route: "POST /api/admin/instruments",
      traceId,
    });
  }
}
