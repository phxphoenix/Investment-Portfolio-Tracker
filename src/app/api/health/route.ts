import { NextResponse } from "next/server";
import { getRuntimePool } from "@/db/client";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const pool = getRuntimePool();
    await pool.query("SELECT 1");
    return NextResponse.json(
      { ok: true, db: "up", version: "0.1.0" },
      { status: 200 }
    );
  } catch {
    return NextResponse.json(
      { ok: false, db: "down", version: "0.1.0" },
      { status: 503 }
    );
  }
}
