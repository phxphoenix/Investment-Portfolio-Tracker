import { NextResponse } from "next/server";
import {
  assertNoBodyUserIdSpoofing,
  parseJsonBody,
} from "@/features/ledger/server/http";
import {
  deleteTransaction,
  getTransactionById,
  updateTransaction,
} from "@/features/ledger/server/repository";
import { createTraceId, handleRouteError } from "@/lib/api-error";
import { requireSession } from "@/lib/auth-guards";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const traceId = createTraceId(request);
  try {
    const session = await requireSession(request.headers);
    const { id } = await context.params;

    const tx = await getTransactionById(session.user.id, id);
    return NextResponse.json({ ok: true, data: tx }, { status: 200 });
  } catch (err) {
    return handleRouteError(err, {
      instance: "/api/transactions/[id]",
      traceId,
      route: "GET /api/transactions/[id]",
    });
  }
}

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

    const updated = await updateTransaction(session.user.id, id, body);
    return NextResponse.json({ ok: true, data: updated }, { status: 200 });
  } catch (err) {
    return handleRouteError(err, {
      instance: "/api/transactions/[id]",
      traceId,
      route: "PATCH /api/transactions/[id]",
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

    const result = await deleteTransaction(session.user.id, id);
    return NextResponse.json({ ok: true, data: result }, { status: 200 });
  } catch (err) {
    return handleRouteError(err, {
      instance: "/api/transactions/[id]",
      traceId,
      route: "DELETE /api/transactions/[id]",
    });
  }
}
