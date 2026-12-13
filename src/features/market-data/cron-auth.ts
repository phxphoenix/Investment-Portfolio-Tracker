import crypto from "node:crypto";
import { ApiError } from "@/lib/api-error";

function sha256Buffer(value: string): Buffer {
  return crypto.createHash("sha256").update(value, "utf8").digest();
}

/**
 * Constant-time verification of `Authorization: Bearer <CRON_SECRET>`.
 * Hashing both inputs with SHA-256 guarantees fixed 32-byte buffers for
 * `crypto.timingSafeEqual`, preventing secret length leakage.
 */
export function verifyCronAuthorization(
  authorizationHeader: string | null,
  expectedSecret: string | undefined = process.env.CRON_SECRET
): void {
  const secret = expectedSecret?.trim();
  if (!secret || secret.length === 0) {
    throw new ApiError({
      status: 401,
      code: "UNAUTHORIZED",
      title: "Cron Secret Not Configured",
      detail: "CRON_SECRET is not configured on the server.",
    });
  }

  if (!authorizationHeader) {
    throw new ApiError({
      status: 401,
      code: "UNAUTHORIZED",
      title: "Missing Authorization",
      detail: "A valid Bearer CRON_SECRET token is required.",
    });
  }

  const match = /^Bearer\s+(.+)$/i.exec(authorizationHeader.trim());
  const providedToken = match?.[1]?.trim();

  if (!providedToken) {
    throw new ApiError({
      status: 401,
      code: "UNAUTHORIZED",
      title: "Malformed Authorization Header",
      detail: "Authorization header must use Bearer scheme.",
    });
  }

  const expectedDigest = sha256Buffer(secret);
  const providedDigest = sha256Buffer(providedToken);

  if (!crypto.timingSafeEqual(expectedDigest, providedDigest)) {
    throw new ApiError({
      status: 401,
      code: "UNAUTHORIZED",
      title: "Invalid Cron Secret",
      detail: "Provided Bearer token does not match CRON_SECRET.",
    });
  }
}
