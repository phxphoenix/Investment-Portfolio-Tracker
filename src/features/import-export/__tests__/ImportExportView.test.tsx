import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PrivacyModeProvider } from "@/components/shell/PrivacyModeContext";
import { ImportExportView } from "@/features/import-export/components/ImportExportView";
import { MAX_IMPORT_FILE_BYTES } from "@/features/import-export/contracts";
import type { AccountDto } from "@/features/ledger/contracts";

const SAMPLE_ACCOUNTS: AccountDto[] = [
  {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    name: "XTB",
    brokerType: "XTB",
    currency: "PLN",
    transactionCount: 2,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  },
  {
    id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    name: "mBank",
    brokerType: "MBANK",
    currency: "PLN",
    transactionCount: 0,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  },
];

const SAMPLE_PREVIEW = {
  fileName: "xtb_export_2026.xlsx",
  preset: "xtb" as const,
  detectedHeaders: ["Time", "Symbol", "Type", "Volume", "Open Price", "Currency"],
  suggestedMapping: {
    executedAt: "Time",
    symbol: "Symbol",
    type: "Type",
    quantity: "Volume",
    unitPrice: "Open Price",
    currency: "Currency",
  },
  appliedMapping: {
    executedAt: "Time",
    symbol: "Symbol",
    type: "Type",
    quantity: "Volume",
    unitPrice: "Open Price",
    currency: "Currency",
  },
  totalRows: 3,
  newRows: 1,
  duplicateRows: 1,
  errorRows: 1,
  items: [
    {
      rowNumber: 1,
      status: "VALID_NEW" as const,
      executedAt: "2026-12-08T10:14:00.000Z",
      ticker: "VWCE.DE",
      isin: "IE00BK5BQT80",
      mic: "XETR" as const,
      type: "BUY" as const,
      quantity: "5.00000000",
      unitPrice: "112.40",
      currency: "EUR",
      fxRateToBase: "4.3000",
      fee: "0",
      splitRatio: null,
      accountId: SAMPLE_ACCOUNTS[0]!.id,
      accountName: "XTB",
      instrumentId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      notes: null,
      importHash: "9f3a".repeat(16),
      duplicateReason: null,
      errors: [],
      candidate: {
        accountId: SAMPLE_ACCOUNTS[0]!.id,
        instrumentId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        type: "BUY" as const,
        executedAt: "2026-12-08T10:14:00.000Z",
        quantity: "5.00000000",
        unitPrice: "112.40",
        currency: "EUR",
        fxRateToBase: "4.3000",
        fee: "0",
        splitRatio: null,
        notes: null,
      },
    },
    {
      rowNumber: 2,
      status: "DUPLICATE" as const,
      executedAt: "2026-12-02T09:15:00.000Z",
      ticker: "MSFT",
      isin: "US5949181045",
      mic: "XNAS" as const,
      type: "BUY" as const,
      quantity: "1.00000000",
      unitPrice: "410.00",
      currency: "USD",
      fxRateToBase: "4.1000",
      fee: "0",
      splitRatio: null,
      accountId: SAMPLE_ACCOUNTS[0]!.id,
      accountName: "XTB",
      instrumentId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      notes: null,
      importHash: "1234".repeat(16),
      duplicateReason:
        "Skipped — deterministic SHA-256 import_hash already exists in ledger",
      errors: [],
      candidate: null,
    },
    {
      rowNumber: 19,
      status: "ERROR" as const,
      executedAt: null,
      ticker: "CDR.WA",
      isin: null,
      mic: "XWAR" as const,
      type: "BUY" as const,
      quantity: "-2.0",
      unitPrice: "150.00",
      currency: "PLN",
      fxRateToBase: "1",
      fee: "0",
      splitRatio: null,
      accountId: SAMPLE_ACCOUNTS[0]!.id,
      accountName: "XTB",
      instrumentId: null,
      notes: null,
      importHash: null,
      duplicateReason: null,
      errors: [
        {
          field: "executedAt",
          code: "INVALID_DATE",
          message: "Invalid ISO date & negative quantity (-2.0).",
        },
      ],
      candidate: null,
    },
  ],
};

describe("ImportExportView Wizard UI (AC-09, AC-10, AC-11, AC-17)", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders empty upload state, preset cards, and triggers Universal CSV download", async () => {
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});
    const fetchMock = vi.fn(async (url: string | URL) => {
      if (String(url).includes("/api/export/csv")) {
        return new Response("executed_at,account_name\n", {
          status: 200,
          headers: { "Content-Type": "text/csv; charset=utf-8" },
        });
      }
      return new Response("{}", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <PrivacyModeProvider initialPrivacyMode={false} syncToServer={false}>
        <ImportExportView initialAccounts={SAMPLE_ACCOUNTS} baseCurrency="PLN" />
      </PrivacyModeProvider>
    );

    expect(
      screen.getByRole("heading", { name: "Import & Export" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Upload Broker CSV or XLSX File" })
    ).toBeInTheDocument();

    const xtbBtn = screen.getByRole("button", { name: /XTB Preset/i });
    expect(xtbBtn).toHaveAttribute("aria-pressed", "true");

    const downloadBtns = screen.getAllByRole("button", {
      name: /Download Universal CSV/i,
    });
    fireEvent.click(downloadBtns[0]!);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith("/api/export/csv");
    });
    clickSpy.mockRestore();
  });

  it("runs dry-run preview, renders NEW/DUPLICATE/ERROR badges, respects Privacy Mode, opens Column Mapper, and commits valid rows atomically", async () => {
    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const target = String(url);
      if (target.includes("/api/import/preview")) {
        return new Response(
          JSON.stringify({ ok: true, data: SAMPLE_PREVIEW }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (target.includes("/api/import/commit")) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        expect(body.items).toHaveLength(1);
        expect(body.skippedDuplicateCount).toBe(1);
        expect(body.errorCount).toBe(1);
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              importedCount: 1,
              skippedDuplicateCount: 1,
              errorCount: 1,
              importedIds: ["eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("{}", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const { rerender } = render(
      <PrivacyModeProvider initialPrivacyMode={false} syncToServer={false}>
        <ImportExportView initialAccounts={SAMPLE_ACCOUNTS} baseCurrency="PLN" />
      </PrivacyModeProvider>
    );

    const fileInput = screen.getByLabelText("Upload CSV or XLSX file");
    const sampleFile = new File(["Time,Symbol\n"], "xtb_export_2026.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });

    fireEvent.change(fileInput, { target: { files: [sampleFile] } });

    await waitFor(() => {
      expect(screen.getByText("+ NEW")).toBeInTheDocument();
    });
    expect(screen.getByText("≡ DUPLICATE")).toBeInTheDocument();
    expect(screen.getByText("! ERROR")).toBeInTheDocument();
    expect(screen.getByText("1 New")).toBeInTheDocument();
    expect(screen.getByText("1 Skipped")).toBeInTheDocument();
    expect(screen.getByText("1 Isolated")).toBeInTheDocument();
    expect(screen.getByText("112.40 EUR")).toBeInTheDocument();

    // Privacy Mode masks monetary unit prices in preview (AC-09)
    rerender(
      <PrivacyModeProvider initialPrivacyMode={true} syncToServer={false}>
        <ImportExportView initialAccounts={SAMPLE_ACCOUNTS} baseCurrency="PLN" />
      </PrivacyModeProvider>
    );
    expect(screen.queryByText("112.40 EUR")).not.toBeInTheDocument();
    expect(screen.getByText("*** EUR")).toBeInTheDocument();

    // Open Custom Column Mapper Modal and re-preview
    fireEvent.click(
      screen.getByRole("button", { name: /Open Custom Column Mapper/i })
    );
    expect(
      screen.getByRole("dialog", { name: /Interactive Column Mapper/i })
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Map Executed Timestamp"), {
      target: { value: "Time" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Run Dry-Run Preview" })
    );

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    // Commit valid rows atomically
    fireEvent.click(
      screen.getByRole("button", { name: "Commit 1 Valid Rows Atomically" })
    );

    await waitFor(() => {
      expect(
        screen.getByText("Import Committed Atomically")
      ).toBeInTheDocument();
    });
    expect(screen.getByText("1 Rows")).toBeInTheDocument();
  });

  it("rejects files exceeding 5 MB immediately with accessible error alert", async () => {
    render(
      <PrivacyModeProvider initialPrivacyMode={false} syncToServer={false}>
        <ImportExportView initialAccounts={SAMPLE_ACCOUNTS} baseCurrency="PLN" />
      </PrivacyModeProvider>
    );

    const fileInput = screen.getByLabelText("Upload CSV or XLSX file");
    const bigFile = new File(["x"], "huge.csv", { type: "text/csv" });
    Object.defineProperty(bigFile, "size", { value: MAX_IMPORT_FILE_BYTES + 10 });

    fireEvent.change(fileInput, { target: { files: [bigFile] } });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("413 Payload Too Large");
  });
});
