import { NextResponse } from "next/server";
import { AdminInviteCreateSchema } from "@/features/admin/contracts";
import {
  createAdminInvite,
  listAdminInvites,
} from "@/features/admin/server/admin-service";
import { parseOptionalJsonBody } from "@/features/admin/server/http";
import { createTraceId, handleRouteError } from "@/lib/api-error";
import { requireAdmin } from "@/lib/auth-guards";

export async function GET(request: Request) {
  const traceId = createTraceId(request);
  try {
    await requireAdmin(request.headers);
    const items = await listAdminInvites();
    return NextResponse.json({ items });
  } catch (err) {
    return handleRouteError(err, {
      instance: "/api/admin/invites",
      route: "GET /api/admin/invites",
      traceId,
    });
  }
}

export async function POST(request: Request) {
  const traceId = createTraceId(request);
  try {
    const session = await requireAdmin(request.headers);
    const rawBody = await parseOptionalJsonBody(request);
    const input = AdminInviteCreateSchema.parse(rawBody);
    const created = await createAdminInvite(session.user.id, input, traceId);
    return NextResponse.json(created, { status: 201 });
  } catch (err) {
    return handleRouteError(err, {
      instance: "/api/admin/invites",
      route: "POST /api/admin/invites",
      traceId,
    });
  }
}
