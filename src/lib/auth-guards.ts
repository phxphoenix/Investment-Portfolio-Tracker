import { getSessionCookie } from "better-auth/cookies";
import { headers } from "next/headers";
import { withAuthTransaction } from "@/db/client";
import { getAuth, runInAuthTx } from "@/features/auth/server/auth";
import { ApiError } from "@/lib/api-error";
import { isFeatureEnabled } from "@/lib/env";

export interface AuthenticatedSession {
  user: {
    id: string;
    email: string;
    name: string;
    role: "USER" | "ADMIN";
    tier: "FREE" | "PRO";
    status: "ACTIVE" | "SUSPENDED";
    baseCurrency: string;
    privacyMode: boolean;
  };
  session: {
    id: string;
    token: string;
    expiresAt: Date;
  };
}

async function loadAuthenticatedSession(
  requestHeaders?: Headers
): Promise<AuthenticatedSession | null> {
  const hdrs = requestHeaders ?? (await headers());

  // Short-circuit before touching PostgreSQL or Better Auth when no session cookie is present.
  if (!getSessionCookie(hdrs)) {
    return null;
  }

  const raw = await runInAuthTx(async () =>
    getAuth().api.getSession({ headers: hdrs })
  );

  if (!raw?.user || !raw.session) {
    return null;
  }

  const userRow = await withAuthTransaction(async (_tx, client) => {
    const res = await client.query<{
      id: string;
      email: string;
      name: string;
      role: "USER" | "ADMIN";
      tier: "FREE" | "PRO";
      status: "ACTIVE" | "SUSPENDED";
      base_currency: string;
      privacy_mode: boolean;
    }>(
      `SELECT id, email, name, role, tier, status, base_currency, privacy_mode
       FROM public.users
       WHERE id = $1
       LIMIT 1`,
      [raw.user.id]
    );
    return res.rows[0] ?? null;
  });

  if (!userRow) {
    return null;
  }

  return {
    user: {
      id: userRow.id,
      email: userRow.email,
      name: userRow.name,
      role: userRow.role,
      tier: userRow.tier,
      status: userRow.status,
      baseCurrency: userRow.base_currency,
      privacyMode: Boolean(userRow.privacy_mode),
    },
    session: {
      id: raw.session.id,
      token: raw.session.token,
      expiresAt: new Date(raw.session.expiresAt),
    },
  };
}

export async function getOptionalSession(
  requestHeaders?: Headers
): Promise<AuthenticatedSession | null> {
  const session = await loadAuthenticatedSession(requestHeaders);
  if (!session || session.user.status === "SUSPENDED") {
    return null;
  }
  return session;
}

export async function requireSession(
  requestHeaders?: Headers
): Promise<AuthenticatedSession> {
  const session = await loadAuthenticatedSession(requestHeaders);
  if (!session) {
    throw new ApiError({
      status: 401,
      code: "UNAUTHORIZED",
      title: "Authentication Required",
      detail: "Sign in to access this resource.",
    });
  }
  if (session.user.status === "SUSPENDED") {
    throw new ApiError({
      status: 403,
      code: "ACCOUNT_SUSPENDED",
      title: "Account Suspended",
      detail: "Your account is currently suspended.",
    });
  }
  return session;
}

export async function requireAdmin(
  requestHeaders?: Headers
): Promise<AuthenticatedSession> {
  const session = await requireSession(requestHeaders);
  if (!isFeatureEnabled("ADMIN_CONSOLE_ENABLED")) {
    throw new ApiError({
      status: 503,
      code: "ADMIN_CONSOLE_DISABLED",
      title: "Admin Console Disabled",
      detail: "Administrative endpoints are temporarily disabled.",
    });
  }
  if (session.user.role !== "ADMIN") {
    throw new ApiError({
      status: 403,
      code: "FORBIDDEN",
      title: "Administrator Access Required",
      detail: "You do not have permission to access administrative endpoints.",
    });
  }
  return session;
}

/**
 * Privacy-by-Design boundary guard (AC-16):
 * Rejects any attempt by USER or ADMIN to query another tenant's portfolio resource.
 */
export function assertSelfTenantAccess(
  session: AuthenticatedSession,
  requestedUserId?: string | null
): void {
  if (requestedUserId && requestedUserId !== session.user.id) {
    throw new ApiError({
      status: 403,
      code: "TENANT_ACCESS_FORBIDDEN",
      title: "Cross-Tenant Access Prohibited",
      detail:
        "Privacy-by-Design isolation forbids inspecting another tenant's portfolio data.",
    });
  }
}
