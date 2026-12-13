import bcrypt from "bcryptjs";
import { getRuntimePool } from "@/db/client";
import { executeWithAuthContext, type QueryPoolLike } from "@/db/rls";
import {
  type RegisterInput,
  RegisterInputSchema,
} from "@/features/auth/contracts";
import {
  hashInviteCode,
  normalizeInviteCode,
  STARTER_ACCOUNTS,
  validateInviteRecord,
} from "@/features/auth/server/invite-utils";
import { ApiError } from "@/lib/api-error";
import { isInviteOnlyEnabled } from "@/lib/env";

export interface RegisteredUserSummary {
  id: string;
  email: string;
  name: string;
  role: "USER" | "ADMIN";
  tier: "FREE" | "PRO";
  status: "ACTIVE" | "SUSPENDED";
  baseCurrency: string;
  privacyMode: boolean;
  starterAccounts: Array<{
    id: string;
    name: string;
    brokerType: string;
    currency: string;
  }>;
}

export async function registerUserWithInvite(
  rawInput: unknown,
  options?: {
    pool?: QueryPoolLike;
    inviteOnly?: boolean;
    now?: Date;
  }
): Promise<RegisteredUserSummary> {
  const input: RegisterInput = RegisterInputSchema.parse(rawInput);
  const inviteOnly = options?.inviteOnly ?? isInviteOnlyEnabled();
  const now = options?.now ?? new Date();
  const pool = options?.pool ?? getRuntimePool();

  if (inviteOnly && (!input.inviteCode || input.inviteCode.trim() === "")) {
    throw new ApiError({
      status: 403,
      code: "INVITE_REQUIRED",
      title: "Invite Code Required",
      detail:
        "Registration is currently invite-only. Enter a valid administrator invite code.",
      errors: [
        {
          pointer: "/inviteCode",
          code: "INVITE_REQUIRED",
          message: "Invite code is required.",
        },
      ],
    });
  }

  const passwordHash = await bcrypt.hash(input.password, 12);

  return executeWithAuthContext(pool, async (client) => {
    let inviteId: string | null = null;

    if (inviteOnly && input.inviteCode) {
      const normalized = normalizeInviteCode(input.inviteCode);
      const codeHash = hashInviteCode(normalized);

      const inviteRes = await client.query<{
        id: string;
        max_uses: number;
        used_count: number;
        revoked_at: Date | string | null;
        expires_at: Date | string | null;
      }>(
        `SELECT id, max_uses, used_count, revoked_at, expires_at
         FROM public.invite_codes
         WHERE code_hash = $1
         FOR UPDATE`,
        [codeHash]
      );

      const row = inviteRes.rows[0];
      const check = validateInviteRecord(
        row
          ? {
              id: row.id,
              maxUses: Number(row.max_uses),
              usedCount: Number(row.used_count),
              revokedAt: row.revoked_at ? new Date(row.revoked_at) : null,
              expiresAt: row.expires_at ? new Date(row.expires_at) : null,
            }
          : null,
        now
      );

      if (!check.valid) {
        throw new ApiError({
          status: 403,
          code: check.reason,
          title: "Invite Code Rejected",
          detail:
            "The provided invite code is invalid, revoked, expired, or already consumed.",
          errors: [
            {
              pointer: "/inviteCode",
              code: check.reason,
              message: "Invalid or already consumed invite code.",
            },
          ],
        });
      }

      inviteId = row!.id;
    }

    const existing = await client.query<{ id: string }>(
      `SELECT id FROM public.users WHERE lower(email) = lower($1) LIMIT 1`,
      [input.email]
    );
    if (existing.rows.length > 0) {
      throw new ApiError({
        status: 409,
        code: "EMAIL_IN_USE",
        title: "Email Already Registered",
        detail: "An account with this email address already exists.",
        errors: [
          {
            pointer: "/email",
            code: "EMAIL_IN_USE",
            message: "Email is already registered.",
          },
        ],
      });
    }

    const userRes = await client.query<{
      id: string;
      email: string;
      name: string;
      role: "USER" | "ADMIN";
      tier: "FREE" | "PRO";
      status: "ACTIVE" | "SUSPENDED";
      base_currency: string;
      privacy_mode: boolean;
    }>(
      `INSERT INTO public.users (email, email_verified, name, role, tier, status, base_currency, privacy_mode)
       VALUES ($1, false, $2, 'USER', 'FREE', 'ACTIVE', 'PLN', false)
       RETURNING id, email, name, role, tier, status, base_currency, privacy_mode`,
      [input.email, input.name]
    );

    const createdUser = userRes.rows[0]!;

    await client.query(
      `INSERT INTO public.auth_accounts (user_id, account_id, provider_id, password)
       VALUES ($1, $2, 'credential', $3)`,
      [createdUser.id, createdUser.id, passwordHash]
    );

    if (inviteId) {
      const consumeRes = await client.query<{ id: string }>(
        `UPDATE public.invite_codes
         SET used_count = used_count + 1,
             used_by_user_id = $2,
             consumed_at = now()
         WHERE id = $1
           AND used_count < max_uses
           AND revoked_at IS NULL
         RETURNING id`,
        [inviteId, createdUser.id]
      );
      if (consumeRes.rows.length === 0) {
        throw new ApiError({
          status: 403,
          code: "INVITE_EXHAUSTED",
          title: "Invite Code Rejected",
          detail: "Invite code was consumed concurrently.",
        });
      }
    }

    // Bind app.user_id inside the same ACID transaction so starter logical accounts satisfy FORCE RLS
    await client.query(`SELECT set_config('app.user_id', $1, true)`, [
      createdUser.id,
    ]);

    const starterAccounts: RegisteredUserSummary["starterAccounts"] = [];
    for (const acc of STARTER_ACCOUNTS) {
      const accRes = await client.query<{
        id: string;
        name: string;
        broker_type: string;
        currency: string;
      }>(
        `INSERT INTO public.accounts (user_id, name, broker_type, currency)
         VALUES ($1, $2, $3, $4)
         RETURNING id, name, broker_type, currency`,
        [createdUser.id, acc.name, acc.brokerType, acc.currency]
      );
      const inserted = accRes.rows[0]!;
      starterAccounts.push({
        id: inserted.id,
        name: inserted.name,
        brokerType: inserted.broker_type,
        currency: inserted.currency,
      });
    }

    return {
      id: createdUser.id,
      email: createdUser.email,
      name: createdUser.name,
      role: createdUser.role,
      tier: createdUser.tier,
      status: createdUser.status,
      baseCurrency: createdUser.base_currency,
      privacyMode: createdUser.privacy_mode,
      starterAccounts,
    };
  });
}
