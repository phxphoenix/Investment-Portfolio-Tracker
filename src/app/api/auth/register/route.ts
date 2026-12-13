import { NextResponse } from "next/server";
import { RegisterInputSchema } from "@/features/auth/contracts";
import { getAuth, runInAuthTx } from "@/features/auth/server/auth";
import { registerUserWithInvite } from "@/features/auth/server/register-service";
import { createTraceId, handleRouteError } from "@/lib/api-error";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const traceId = createTraceId(request);
  try {
    const rawBody = await request.json().catch(() => null);
    const parsed = RegisterInputSchema.parse(rawBody);
    const user = await registerUserWithInvite(parsed);

    const signInResponse = await runInAuthTx(() =>
      getAuth().api.signInEmail({
        body: {
          email: parsed.email,
          password: parsed.password,
        },
        headers: request.headers,
        asResponse: true,
      })
    );

    const response = NextResponse.json(
      { ok: true, data: user },
      { status: 201 }
    );

    const setCookies =
      typeof signInResponse.headers.getSetCookie === "function"
        ? signInResponse.headers.getSetCookie()
        : [];
    if (setCookies.length > 0) {
      for (const cookieHeader of setCookies) {
        response.headers.append("set-cookie", cookieHeader);
      }
    } else {
      const fallbackCookie = signInResponse.headers.get("set-cookie");
      if (fallbackCookie) {
        response.headers.set("set-cookie", fallbackCookie);
      }
    }

    return response;
  } catch (err) {
    return handleRouteError(err, {
      instance: "/api/auth/register",
      traceId,
      route: "POST /api/auth/register",
    });
  }
}
