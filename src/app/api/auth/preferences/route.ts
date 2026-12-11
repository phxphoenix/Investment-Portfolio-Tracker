import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { withTenantTransaction } from "@/db/client";
import { users } from "@/db/schema";
import { UpdatePreferencesSchema } from "@/features/auth/contracts";
import { createTraceId, handleRouteError } from "@/lib/api-error";
import { requireSession } from "@/lib/auth-guards";

export const dynamic = "force-dynamic";

export async function PATCH(request: Request) {
  const traceId = createTraceId(request);
  try {
    const session = await requireSession(request.headers);
    const rawBody = await request.json().catch(() => null);
    const input = UpdatePreferencesSchema.parse(rawBody);

    const updated = await withTenantTransaction(session.user.id, async (db) => {
      const updates: {
        privacyMode?: boolean;
        baseCurrency?: string;
        updatedAt: Date;
      } = {
        updatedAt: new Date(),
      };
      if (input.privacyMode !== undefined) {
        updates.privacyMode = input.privacyMode;
      }
      if (input.baseCurrency !== undefined) {
        updates.baseCurrency = input.baseCurrency;
      }

      const [row] = await db
        .update(users)
        .set(updates)
        .where(eq(users.id, session.user.id))
        .returning({
          privacyMode: users.privacyMode,
          baseCurrency: users.baseCurrency,
        });
      return row;
    });

    return NextResponse.json({
      ok: true,
      data: updated ?? {
        privacyMode: input.privacyMode ?? session.user.privacyMode,
        baseCurrency: input.baseCurrency ?? session.user.baseCurrency,
      },
    });
  } catch (err) {
    return handleRouteError(err, {
      instance: "/api/auth/preferences",
      traceId,
      route: "PATCH /api/auth/preferences",
    });
  }
}
