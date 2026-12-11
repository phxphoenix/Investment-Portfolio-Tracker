import { NextResponse } from "next/server";
import { ChangePasswordSchema } from "@/features/auth/contracts";
import { getAuth, runInAuthTx } from "@/features/auth/server/auth";
import { ApiError, createTraceId, handleRouteError } from "@/lib/api-error";
import { requireSession } from "@/lib/auth-guards";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const traceId = createTraceId(request);
  try {
    await requireSession(request.headers);
    const rawBody = await request.json().catch(() => null);
    const input = ChangePasswordSchema.parse(rawBody);

    try {
      await runInAuthTx(() =>
        getAuth().api.changePassword({
          body: {
            currentPassword: input.currentPassword,
            newPassword: input.newPassword,
            revokeOtherSessions: false,
          },
          headers: request.headers,
        })
      );
    } catch {
      throw new ApiError({
        status: 400,
        code: "INVALID_CURRENT_PASSWORD",
        title: "Password Update Failed",
        detail: "Current password could not be verified.",
        errors: [
          {
            pointer: "/currentPassword",
            code: "INVALID_CURRENT_PASSWORD",
            message: "Current password is incorrect.",
          },
        ],
      });
    }

    return NextResponse.json({ ok: true, data: { updated: true } });
  } catch (err) {
    return handleRouteError(err, {
      instance: "/api/auth/password",
      traceId,
      route: "POST /api/auth/password",
    });
  }
}
