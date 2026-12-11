import { desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { withTenantTransaction } from "@/db/client";
import { sessions } from "@/db/schema";
import { getAuth, runInAuthTx } from "@/features/auth/server/auth";
import { createTraceId, handleRouteError } from "@/lib/api-error";
import { requireSession } from "@/lib/auth-guards";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const traceId = createTraceId(request);
  try {
    const authSession = await requireSession(request.headers);
    const rows = await withTenantTransaction(
      authSession.user.id,
      async (db) => {
        return db
          .select({
            id: sessions.id,
            expiresAt: sessions.expiresAt,
            ipAddress: sessions.ipAddress,
            userAgent: sessions.userAgent,
            createdAt: sessions.createdAt,
          })
          .from(sessions)
          .where(eq(sessions.userId, authSession.user.id))
          .orderBy(desc(sessions.createdAt));
      }
    );

    return NextResponse.json({
      ok: true,
      data: rows.map((row) => ({
        id: row.id,
        expiresAt: row.expiresAt.toISOString(),
        ipAddress: row.ipAddress,
        userAgent: row.userAgent,
        createdAt: row.createdAt.toISOString(),
        isCurrent: row.id === authSession.session.id,
      })),
    });
  } catch (err) {
    return handleRouteError(err, {
      instance: "/api/auth/sessions",
      traceId,
      route: "GET /api/auth/sessions",
    });
  }
}

export async function DELETE(request: Request) {
  const traceId = createTraceId(request);
  try {
    await requireSession(request.headers);
    await runInAuthTx(() =>
      getAuth().api.revokeOtherSessions({
        headers: request.headers,
      })
    );
    return NextResponse.json({ ok: true, data: { revokedOthers: true } });
  } catch (err) {
    return handleRouteError(err, {
      instance: "/api/auth/sessions",
      traceId,
      route: "DELETE /api/auth/sessions",
    });
  }
}
