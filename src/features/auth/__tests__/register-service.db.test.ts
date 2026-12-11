import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  executeWithTenantContext,
  type QueryClientLike,
  type QueryPoolLike,
} from "@/db/rls";
import { hashInviteCode } from "@/features/auth/server/invite-utils";
import { registerUserWithInvite } from "@/features/auth/server/register-service";
import { ApiError } from "@/lib/api-error";

describe("Invite-only registration DB integration (AC-14)", () => {
  let db: PGlite;
  let runtimePool: QueryPoolLike;

  beforeAll(async () => {
    db = new PGlite();
    await db.waitReady;

    const m1 = fs.readFileSync(
      path.resolve(process.cwd(), "drizzle/0001_initial_schema.sql"),
      "utf8"
    );
    const m2 = fs.readFileSync(
      path.resolve(process.cwd(), "drizzle/0002_rls_and_roles.sql"),
      "utf8"
    );
    await db.exec(m1);
    await db.exec(m2);

    const client: QueryClientLike = {
      async query<T = Record<string, unknown>>(text: string, values?: unknown[]) {
        if (text.trim().toUpperCase() === "BEGIN") {
          await db.query("BEGIN");
          await db.query("SET LOCAL ROLE app_runtime");
          return { rows: [] as T[] };
        }
        const res = await db.query<T>(text, values);
        return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
      },
      release() {},
    };

    runtimePool = { connect: async () => client };

    // Seed one valid single-use invite code and one revoked code
    await db.query("BEGIN");
    await db.query("SELECT set_config('app.system_scope', 'admin_directory', true)");
    await db.query(
      `INSERT INTO public.invite_codes (code_hash, code_prefix, max_uses)
       VALUES ($1, 'INV-2026', 1)`,
      [hashInviteCode("INV-2026-ALPHA")]
    );
    await db.query(
      `INSERT INTO public.invite_codes (code_hash, code_prefix, max_uses, revoked_at)
       VALUES ($1, 'INV-REV', 1, now())`,
      [hashInviteCode("INV-REVOKED-1")]
    );
    await db.query("COMMIT");
  });

  afterAll(async () => {
    await db.close();
  });

  it("rejects registration with missing, unknown, or revoked invite codes (403)", async () => {
    await expect(
      registerUserWithInvite(
        {
          email: "noinvite@example.com",
          name: "No Invite",
          password: "StrongPassword123!",
        },
        { pool: runtimePool, inviteOnly: true }
      )
    ).rejects.toMatchObject({ status: 403, code: "INVITE_REQUIRED" });

    await expect(
      registerUserWithInvite(
        {
          email: "badinvite@example.com",
          name: "Bad Invite",
          password: "StrongPassword123!",
          inviteCode: "INV-DOES-NOT-EXIST",
        },
        { pool: runtimePool, inviteOnly: true }
      )
    ).rejects.toMatchObject({ status: 403, code: "INVITE_INVALID" });

    await expect(
      registerUserWithInvite(
        {
          email: "revoked@example.com",
          name: "Revoked",
          password: "StrongPassword123!",
          inviteCode: "inv-revoked-1",
        },
        { pool: runtimePool, inviteOnly: true }
      )
    ).rejects.toMatchObject({ status: 403, code: "INVITE_REVOKED" });
  });

  it("atomically registers user, hashes password with bcrypt, consumes invite, and seeds 5 starter accounts", async () => {
    const rawPassword = "StrongPassword123!";
    const created = await registerUserWithInvite(
      {
        email: "Investor@Example.com",
        name: "Alex Kowalski",
        password: rawPassword,
        inviteCode: " inv-2026-alpha ",
      },
      { pool: runtimePool, inviteOnly: true }
    );

    expect(created.email).toBe("investor@example.com");
    expect(created.role).toBe("USER");
    expect(created.baseCurrency).toBe("PLN");
    expect(created.starterAccounts.map((a) => a.name)).toEqual([
      "XTB",
      "mBank",
      "IKE",
      "IKZE",
      "Crypto",
    ]);

    // Verify password stored hashed (never plaintext)
    const authAccRes = await db.query<{ password: string }>(
      `SELECT password FROM public.auth_accounts WHERE user_id = $1`,
      [created.id]
    );
    expect(authAccRes.rows[0]?.password).toMatch(/^\$2[aby]\$12\$/);
    expect(authAccRes.rows[0]?.password).not.toBe(rawPassword);

    // Verify starter accounts are visible under tenant RLS
    await executeWithTenantContext(runtimePool, created.id, async (client) => {
      const accs = await client.query<{ name: string }>(
        `SELECT name FROM public.accounts ORDER BY created_at ASC`
      );
      expect(accs.rows).toHaveLength(5);
    });

    // Reusing the same single-use code is rejected with 403 INVITE_EXHAUSTED
    try {
      await registerUserWithInvite(
        {
          email: "second@example.com",
          name: "Second User",
          password: "AnotherStrongPassword123!",
          inviteCode: "INV-2026-ALPHA",
        },
        { pool: runtimePool, inviteOnly: true }
      );
      throw new Error("Expected exhausted invite error");
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).status).toBe(403);
      expect((err as ApiError).code).toBe("INVITE_EXHAUSTED");
    }
  });
});
