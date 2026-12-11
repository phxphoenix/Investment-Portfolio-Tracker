import { NextResponse } from "next/server";
import {
  assertCsvImportEnabled,
  parseMultipartImportPayload,
} from "@/features/import-export/server/http-helpers";
import { previewImport } from "@/features/import-export/server/import-service";
import {
  assertNoBodyUserIdSpoofing,
  assertTenantQueryAccess,
  parseJsonBody,
} from "@/features/ledger/server/http";
import { createTraceId, handleRouteError } from "@/lib/api-error";
import { requireSession } from "@/lib/auth-guards";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const traceId = createTraceId(request);
  try {
    const session = await requireSession(request.headers);
    assertTenantQueryAccess(session, request);
    assertCsvImportEnabled();

    const contentType = request.headers.get("content-type") ?? "";
    let result;

    if (contentType.includes("multipart/form-data")) {
      const payload = await parseMultipartImportPayload(request);
      result = await previewImport(session.user.id, {
        kind: "file",
        ...payload,
      });
    } else {
      const body = await parseJsonBody(request);
      assertNoBodyUserIdSpoofing(session, body);
      result = await previewImport(session.user.id, {
        kind: "json",
        body,
      });
    }

    return NextResponse.json(
      { ok: true, data: result },
      { status: 200, headers: { "x-trace-id": traceId } }
    );
  } catch (err) {
    return handleRouteError(err, {
      instance: "/api/import/preview",
      traceId,
      route: "POST /api/import/preview",
    });
  }
}
