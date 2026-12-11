import fs from "node:fs";
import path from "node:path";
import { createMigratorPool } from "@/db/client";

async function runMigrations() {
  const drizzleDir = path.resolve(process.cwd(), "drizzle");
  const files = fs
    .readdirSync(drizzleDir)
    .filter((f) => f.endsWith(".sql"))
    .sort((a, b) => a.localeCompare(b));

  const pool = createMigratorPool();
  try {
    for (const file of files) {
      const sqlText = fs.readFileSync(path.join(drizzleDir, file), "utf8");
      console.info(`[db:migrate] Applying ${file}...`);
      await pool.query(sqlText);
    }
    console.info(`[db:migrate] Applied ${files.length} migration files.`);
  } finally {
    await pool.end();
  }
}

runMigrations().catch((err) => {
  console.error("[db:migrate] Failed:", err);
  process.exit(1);
});
