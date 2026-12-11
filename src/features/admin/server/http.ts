import { ApiError } from "@/lib/api-error";

function createInvalidJsonError(): ApiError {
  return new ApiError({
    status: 400,
    code: "INVALID_JSON",
    title: "Invalid JSON Payload",
    detail: "Request body must be valid JSON.",
  });
}

/**
 * Parses a required JSON request body, converting SyntaxError / malformed body
 * failures into a 400 RFC 9457 INVALID_JSON ApiError.
 */
export async function parseJsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw createInvalidJsonError();
  }
}

/**
 * Parses an optional JSON request body (returning `{}` when empty) while
 * rejecting malformed non-empty payloads with 400 INVALID_JSON.
 */
export async function parseOptionalJsonBody(
  request: Request
): Promise<unknown> {
  const text = await request.text();
  if (text.trim().length === 0) {
    return {};
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw createInvalidJsonError();
  }
}
