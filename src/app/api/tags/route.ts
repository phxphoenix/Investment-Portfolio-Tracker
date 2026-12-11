import { NextResponse } from "next/server";
import { withTenantTransaction } from "@/db/client";
import { CreateTagSchema } from "@/features/taxonomy/contracts";
import {
  createUserTag,
  listUserTags,
} from "@/features/taxonomy/server/repository";
import { createTraceId, handleRouteError } from "@/lib/api-error";
import { assertSelfTenantAccess, requireSession } from "@/lib/auth-guards";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const traceId = createTraceId(request);
  try {
    const session = await requireSession(request.headers);
    const { searchParams } = new URL(request.url);
    assertSelfTenantAccess(session, searchParams.get("userId"));

    const items = await withTenantTransaction(session.user.id, (db) =>
      listUserTags(db, session.user.id)
    );

    return NextResponse.json({
      ok: true,
      data: {
        items,
        total: items.length,
      },
    });
  } catch (err) {
    return handleRouteError(err, {
      instance: "/api/tags",
      traceId,
      route: "GET /api/tags",
    });
  }
}

export async function POST(request: Request) {
  const traceId = createTraceId(request);
  try {
    const session = await requireSession(request.headers);
    const rawBody = await request.json().catch(() => null);
    const input = CreateTagSchema.parse(rawBody);

    const created = await withTenantTransaction(session.user.id, (db) =>
      createUserTag(db, session.user.id, input)
    );

    return NextResponse.json(
      {
        ok: true,
        data: created,
      },
      { status: 201 }
    );
  } catch (err) {
    return handleRouteError(err, {
      instance: "/api/tags",
      traceId,
      route: "POST /api/tags",
    });
  }
}
