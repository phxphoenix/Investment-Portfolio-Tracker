import { handleCsvExportRequest } from "@/features/import-export/server/http-helpers";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return handleCsvExportRequest(request, "/api/export/transactions");
}
