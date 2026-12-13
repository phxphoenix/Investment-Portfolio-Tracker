import { AsyncLocalStorage } from "node:async_hooks";
import bcrypt from "bcryptjs";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import { withAuthTransaction } from "@/db/client";
import type { QueryClientLike } from "@/db/rls";
import * as schema from "@/db/schema";
import { isInviteOnlyEnabled } from "@/lib/env";

const authTxStorage = new AsyncLocalStorage<QueryClientLike>();

export async function runInAuthTx<T>(fn: () => Promise<T>): Promise<T> {
  if (authTxStorage.getStore()) {
    return fn();
  }
  return withAuthTransaction(async (_tx, client) => {
    return authTxStorage.run(client, fn);
  });
}

function createAuthPoolProxy() {
  const executeQuery = async (textOrConfig: unknown, values?: unknown[]) => {
    const run = async (client: QueryClientLike) => {
      if (typeof textOrConfig === "string") {
        return client.query(textOrConfig, values);
      }
      const cfg = textOrConfig as {
        text: string;
        values?: unknown[];
        rowMode?: "array";
      };
      return client.query(cfg, values);
    };

    const existing = authTxStorage.getStore();
    if (existing) {
      return run(existing);
    }
    return withAuthTransaction(async (_tx, client) => run(client));
  };

  return {
    query: executeQuery,
    connect: async () => {
      const existing = authTxStorage.getStore();
      if (existing) {
        return existing;
      }
      throw new Error(
        "Auth pool connect called outside runInAuthTx transaction context"
      );
    },
    on: () => {},
    end: async () => {},
  };
}

function buildAuthInstance() {
  const authDrizzle = drizzle(createAuthPoolProxy() as unknown as Pool, {
    schema,
  });

  const baseURL =
    process.env.BETTER_AUTH_URL ??
    process.env.NEXT_PUBLIC_APP_URL ??
    "http://localhost:3000";

  const secret =
    process.env.BETTER_AUTH_SECRET ??
    (process.env.NODE_ENV === "production"
      ? undefined
      : "dev_only_fallback_secret_min_32_characters_long");

  return betterAuth({
    appName: "Portfolio Ledger",
    baseURL,
    basePath: "/api/auth",
    secret,
    database: drizzleAdapter(authDrizzle, {
      provider: "pg",
      schema: {
        users: schema.users,
        sessions: schema.sessions,
        auth_accounts: schema.authAccounts,
        verifications: schema.verifications,
      },
    }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      autoSignIn: true,
      password: {
        hash: async (password) => bcrypt.hash(password, 12),
        verify: async ({ hash, password }) => bcrypt.compare(password, hash),
      },
    },
    user: {
      modelName: "users",
      additionalFields: {
        role: {
          type: "string",
          defaultValue: "USER",
          input: false,
        },
        tier: {
          type: "string",
          defaultValue: "FREE",
          input: false,
        },
        status: {
          type: "string",
          defaultValue: "ACTIVE",
          input: false,
        },
        baseCurrency: {
          type: "string",
          defaultValue: "PLN",
          input: false,
        },
        privacyMode: {
          type: "boolean",
          defaultValue: false,
          input: false,
        },
      },
    },
    session: {
      modelName: "sessions",
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
    },
    account: {
      modelName: "auth_accounts",
    },
    verification: {
      modelName: "verifications",
    },
    advanced: {
      database: {
        generateId: "uuid",
      },
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/sign-up/email" && isInviteOnlyEnabled()) {
          throw new APIError("FORBIDDEN", {
            message:
              "Invite-only registration is active. Register with a valid invite code via /api/auth/register.",
          });
        }
      }),
    },
    databaseHooks: {
      session: {
        create: {
          before: async (session) => {
            const client = authTxStorage.getStore();
            if (!client) return { data: session };
            const res = await client.query<{ status: string }>(
              `SELECT status FROM public.users WHERE id = $1 LIMIT 1`,
              [session.userId]
            );
            if (res.rows[0]?.status === "SUSPENDED") {
              throw new APIError("FORBIDDEN", {
                message: "Your account has been suspended.",
              });
            }
            return { data: session };
          },
        },
      },
    },
    plugins: [nextCookies()],
  });
}

let cachedAuth: ReturnType<typeof buildAuthInstance> | null = null;

export function getAuth() {
  if (!cachedAuth) {
    cachedAuth = buildAuthInstance();
  }
  return cachedAuth;
}
