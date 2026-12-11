import { z } from "zod";

function parseBooleanEnv(defaultValue: boolean) {
  return z
    .string()
    .optional()
    .transform((raw, ctx) => {
      if (raw === undefined || raw.trim() === "") {
        return defaultValue;
      }
      const normalized = raw.trim().toLowerCase();
      if (normalized === "true" || normalized === "1" || normalized === "yes") {
        return true;
      }
      if (
        normalized === "false" ||
        normalized === "0" ||
        normalized === "no"
      ) {
        return false;
      }
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Invalid boolean flag value: "${raw}"`,
      });
      return z.NEVER;
    });
}

const ServerEnvSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  DATABASE_URL: z.string().trim().min(1, "DATABASE_URL is required"),
  DIRECT_DATABASE_URL: z.string().trim().min(1).optional(),
  BETTER_AUTH_SECRET: z
    .string()
    .min(32, "BETTER_AUTH_SECRET must be at least 32 characters"),
  BETTER_AUTH_URL: z
    .string()
    .url("BETTER_AUTH_URL must be a valid URL")
    .default("http://localhost:3000"),
  NEXT_PUBLIC_APP_URL: z
    .string()
    .url("NEXT_PUBLIC_APP_URL must be a valid URL")
    .default("http://localhost:3000"),
  CRON_SECRET: z
    .string()
    .min(32, "CRON_SECRET must be at least 32 characters"),
  INVITE_ONLY_REGISTRATION: parseBooleanEnv(true),
  MARKET_SYNC_ENABLED: parseBooleanEnv(true),
  CSV_IMPORT_ENABLED: parseBooleanEnv(true),
  ADMIN_CONSOLE_ENABLED: parseBooleanEnv(true),
});

const PublicEnvSchema = z.object({
  NEXT_PUBLIC_APP_URL: z
    .string()
    .url()
    .default("http://localhost:3000"),
});

export type ServerEnv = z.infer<typeof ServerEnvSchema>;
export type PublicEnv = z.infer<typeof PublicEnvSchema>;

export function parseServerEnv(
  raw: Record<string, string | undefined> = process.env
): ServerEnv {
  const result = ServerEnvSchema.safeParse(raw);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid server environment configuration: ${details}`);
  }
  return result.data;
}

export function getPublicEnv(
  raw: Record<string, string | undefined> = process.env
): PublicEnv {
  const parsed = PublicEnvSchema.safeParse({
    NEXT_PUBLIC_APP_URL: raw.NEXT_PUBLIC_APP_URL,
  });
  if (!parsed.success) {
    return { NEXT_PUBLIC_APP_URL: "http://localhost:3000" };
  }
  return parsed.data;
}

let cachedProdEnv: ServerEnv | null = null;

export function getServerEnv(): ServerEnv {
  if (process.env.NODE_ENV === "production" && cachedProdEnv) {
    return cachedProdEnv;
  }
  const parsed = parseServerEnv(process.env);
  if (process.env.NODE_ENV === "production") {
    cachedProdEnv = parsed;
  }
  return parsed;
}

export function isInviteOnlyEnabled(): boolean {
  const raw = process.env.INVITE_ONLY_REGISTRATION;
  if (raw === undefined || raw.trim() === "") return true;
  return raw.trim().toLowerCase() !== "false" && raw.trim() !== "0";
}

export function isFeatureEnabled(
  flag:
    | "INVITE_ONLY_REGISTRATION"
    | "MARKET_SYNC_ENABLED"
    | "CSV_IMPORT_ENABLED"
    | "ADMIN_CONSOLE_ENABLED"
): boolean {
  const raw = process.env[flag];
  if (raw === undefined || raw.trim() === "") return true;
  const val = raw.trim().toLowerCase();
  return val !== "false" && val !== "0" && val !== "no";
}
