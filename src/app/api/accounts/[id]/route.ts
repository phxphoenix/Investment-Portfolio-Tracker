import { NextResponse } from "next/server";
import {
  assertNoBodyUserIdSpoofing,
  parseJsonBody,
} from "@/features/ledger/server/http";
import {
  deleteAccount,
  updateAccount,
} from "@/features/ledger/server/repository";
import { createTraceId, handleRouteError } from "@/lib/api-error";
import { requireSession } from "@/lib/auth-guards";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const traceId = createTraceId(request);
  try {
    const session = await requireSession(request.headers);
    const { id } = await context.params;
    const body = await parseJsonBody(request);
    assertNoBodyUserIdSpoofing(session, body);

    const updated = await updateAccount(session.user.id, id, body);
    return NextResponse.json({ ok: true, data: updated }, { status: 200 });
  } catch (err) {
    return handleRouteError(err, {
      instance: "/api/accounts/[id]",
      traceId,
      route: "PATCH /api/accounts/[id]",
    });
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const traceId = createTraceId(request);
  try {
    const session = await requireSession(request.headers);
    const { id } = await context.params;

    const result = await deleteAccount(session.user.id, id);
    return NextResponse.json({ ok: true, data: result }, { status: 200 });
  } catch (err) {
    return handleRouteError(err, {
      instance: "/api/accounts/[id]",
      traceId,
      route: "DELETE /api/accounts/[id]",
    });
  }
}
