import { describe, expect, it } from "vitest";
import { getPublicEnv, parseServerEnv } from "@/lib/env";

describe("env validation", () => {
  const validEnv = {
    NODE_ENV: "production",
    DATABASE_URL: "postgresql://app_runtime:secret@db.example.com:5432/app",
    DIRECT_DATABASE_URL:
      "postgresql://app_migrator:secret@db.example.com:5432/app",
    BETTER_AUTH_SECRET: "a_very_secure_32_character_auth_secret_123",
    BETTER_AUTH_URL: "https://portfolio.example.com",
    NEXT_PUBLIC_APP_URL: "https://portfolio.example.com",
    CRON_SECRET: "b_very_secure_32_character_cron_secret_456",
    INVITE_ONLY_REGISTRATION: "true",
    MARKET_SYNC_ENABLED: "false",
    CSV_IMPORT_ENABLED: "true",
    ADMIN_CONSOLE_ENABLED: "true",
  };

  it("parses valid server configuration and feature flags", () => {
    const parsed = parseServerEnv(validEnv);
    expect(parsed.INVITE_ONLY_REGISTRATION).toBe(true);
    expect(parsed.MARKET_SYNC_ENABLED).toBe(false);
    expect(parsed.CSV_IMPORT_ENABLED).toBe(true);
    expect(parsed.ADMIN_CONSOLE_ENABLED).toBe(true);
    expect(parsed.BETTER_AUTH_URL).toBe("https://portfolio.example.com");
  });

  it("throws descriptive error when required secrets are missing or too short", () => {
    expect(() =>
      parseServerEnv({
        ...validEnv,
        BETTER_AUTH_SECRET: "short",
      })
    ).toThrow(/BETTER_AUTH_SECRET/);

    expect(() =>
      parseServerEnv({
        ...validEnv,
        DATABASE_URL: "",
      })
    ).toThrow(/DATABASE_URL/);

    expect(() =>
      parseServerEnv({
        ...validEnv,
        CRON_SECRET: "short",
      })
    ).toThrow(/CRON_SECRET/);
  });

  it("never exposes server secrets in getPublicEnv()", () => {
    const pub = getPublicEnv(validEnv);
    expect(pub).toEqual({
      NEXT_PUBLIC_APP_URL: "https://portfolio.example.com",
    });
    expect("DATABASE_URL" in pub).toBe(false);
    expect("BETTER_AUTH_SECRET" in pub).toBe(false);
    expect("CRON_SECRET" in pub).toBe(false);
  });
});
