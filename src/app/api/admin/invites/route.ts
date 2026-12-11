import { NextResponse } from "next/server";
import { AdminInviteCreateSchema } from "@/features/admin/contracts";
import {
  createAdminInvite,
  listAdminInvites,
} from "@/features/admin/server/admin-service";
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
    let rawBody: unknown = {};
    const contentType = request.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      const text = await request.text();
      if (text.trim().length > 0) {
        rawBody = JSON.parse(text);
      }
    }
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
