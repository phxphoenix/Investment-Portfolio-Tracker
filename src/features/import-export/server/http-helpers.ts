import { NextResponse } from "next/server";
import {
  type ColumnMapping,
  ColumnMappingSchema,
  type ImportPreset,
  ImportPresetSchema,
  MAX_IMPORT_FILE_BYTES,
} from "@/features/import-export/contracts";
import { exportTransactionsCsv } from "@/features/import-export/server/export-service";
import {
  assertTenantQueryAccess,
  searchParamsToRecord,
} from "@/features/ledger/server/http";
import { ApiError, createTraceId, handleRouteError } from "@/lib/api-error";
import { requireSession } from "@/lib/auth-guards";
import { UuidSchema } from "@/lib/contracts/common";
import { isFeatureEnabled } from "@/lib/env";

export function assertCsvImportEnabled(): void {
  if (!isFeatureEnabled("CSV_IMPORT_ENABLED")) {
    throw new ApiError({
      status: 503,
      code: "CSV_IMPORT_DISABLED",
      title: "CSV Import Disabled",
      detail:
        "CSV/XLSX import endpoints are temporarily disabled by configuration.",
    });
  }
}

export async function parseMultipartImportPayload(request: Request): Promise<{
  buffer: Buffer;
  fileName: string;
  preset: ImportPreset;
  defaultAccountId?: string;
  columnMapping?: ColumnMapping;
}> {
  const contentLength = request.headers.get("content-length");
  if (contentLength) {
    const parsedLen = Number(contentLength);
    if (
      Number.isFinite(parsedLen) &&
      parsedLen > MAX_IMPORT_FILE_BYTES + 65_536
    ) {
      throw new ApiError({
        status: 413,
        code: "PAYLOAD_TOO_LARGE",
        title: "Payload Too Large",
        detail: "Uploaded multipart request exceeds the 5 MB safety limit.",
      });
    }
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    throw new ApiError({
      status: 400,
      code: "INVALID_MULTIPART",
      title: "Invalid Form Data",
      detail: "Request body could not be parsed as multipart/form-data.",
    });
  }

  const fileEntry = formData.get("file");
  if (!fileEntry || !(fileEntry instanceof File)) {
    throw new ApiError({
      status: 400,
      code: "MISSING_FILE",
      title: "File Required",
      detail: "Upload a .csv or .xlsx file in the 'file' form field.",
    });
  }

  if (fileEntry.size > MAX_IMPORT_FILE_BYTES) {
    throw new ApiError({
      status: 413,
      code: "PAYLOAD_TOO_LARGE",
      title: "Payload Too Large",
      detail: "Uploaded file exceeds the 5 MB safety limit.",
    });
  }

  const rawPreset = formData.get("preset");
  const preset = ImportPresetSchema.parse(
    typeof rawPreset === "string" && rawPreset.trim() ? rawPreset : "universal"
  );

  const rawAccountId = formData.get("defaultAccountId");
  const defaultAccountId =
    typeof rawAccountId === "string" && rawAccountId.trim().length > 0
      ? UuidSchema.parse(rawAccountId.trim())
      : undefined;

  const rawMapping = formData.get("columnMapping");
  let columnMapping: ColumnMapping | undefined;
  if (typeof rawMapping === "string" && rawMapping.trim().length > 0) {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawMapping);
    } catch {
      throw new ApiError({
        status: 400,
        code: "INVALID_COLUMN_MAPPING",
        title: "Invalid Column Mapping",
        detail: "columnMapping form field must be valid JSON.",
      });
    }
    columnMapping = ColumnMappingSchema.parse(parsedJson);
  }

  const arrayBuffer = await fileEntry.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);

  return {
    buffer,
    fileName: fileEntry.name || "upload.csv",
    preset,
    defaultAccountId,
    columnMapping,
  };
}

export async function handleCsvExportRequest(
  request: Request,
  instancePath: string
): Promise<NextResponse> {
  const traceId = createTraceId(request);
  try {
    const session = await requireSession(request.headers);
    assertTenantQueryAccess(session, request);

    const query = searchParamsToRecord(request.url);
    const { csv } = await exportTransactionsCsv(session.user.id, query);

    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition":
          'attachment; filename="portfolio-transactions.csv"',
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
        "x-trace-id": traceId,
      },
    });
  } catch (err) {
    return handleRouteError(err, {
      instance: instancePath,
      traceId,
      route: `GET ${instancePath}`,
    });
  }
}
