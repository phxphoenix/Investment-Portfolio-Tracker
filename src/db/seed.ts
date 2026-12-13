import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import { createMigratorPool } from "@/db/client";

async function seed() {
  const pool = createMigratorPool();
  const client = await pool.connect();
  try {
    const seedSqlPath = path.resolve(
      process.cwd(),
      "drizzle/0003_seed_instruments.sql"
    );
    const seedSql = fs.readFileSync(seedSqlPath, "utf8");
    await client.query(seedSql);
    console.info("[db:seed] Seeded baseline global instruments.");

    const adminEmail = process.env.INITIAL_ADMIN_EMAIL?.trim().toLowerCase();
    const adminPassword = process.env.INITIAL_ADMIN_PASSWORD?.trim();
    if (adminEmail && adminPassword) {
      const passwordHash = await bcrypt.hash(adminPassword, 12);
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.system_scope', 'auth', true)");
      const adminRes = await client.query<{ id: string }>(
        `INSERT INTO public.users (email, email_verified, name, role, tier, status)
         VALUES ($1, true, 'Workspace Admin', 'ADMIN', 'PRO', 'ACTIVE')
         ON CONFLICT (email) DO UPDATE SET role = 'ADMIN', status = 'ACTIVE'
         RETURNING id`,
        [adminEmail]
      );
      const adminId = adminRes.rows[0]!.id;
      await client.query(
        `INSERT INTO public.auth_accounts (user_id, account_id, provider_id, password)
         VALUES ($1::uuid, $2::text, 'credential', $3)
         ON CONFLICT (provider_id, account_id) DO UPDATE SET password = EXCLUDED.password`,
        [adminId, adminId, passwordHash]
      );
      await client.query("COMMIT");
      console.info("[db:seed] Seeded initial ADMIN user.");
    }

    const inviteCode = process.env.INITIAL_INVITE_CODE?.trim().toUpperCase();
    if (inviteCode) {
      const codeHash = crypto
        .createHash("sha256")
        .update(inviteCode)
        .digest("hex");
      const prefix = inviteCode.slice(0, 8);
      await client.query("BEGIN");
      await client.query(
        "SELECT set_config('app.system_scope', 'admin_directory', true)"
      );
      await client.query(
        `INSERT INTO public.invite_codes (code_hash, code_prefix, max_uses, note)
         VALUES ($1, $2, 10, 'Initial bootstrap invite')
         ON CONFLICT (code_hash) DO NOTHING`,
        [codeHash, prefix]
      );
      await client.query("COMMIT");
      console.info("[db:seed] Seeded initial invite code.");
    }
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

seed().catch((err) => {
  console.error("[db:seed] Failed:", err);
  process.exit(1);
});
