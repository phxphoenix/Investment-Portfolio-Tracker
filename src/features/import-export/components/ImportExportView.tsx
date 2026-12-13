"use client";

import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  SlidersHorizontal,
  Upload,
} from "lucide-react";
import Link from "next/link";
import React, { useCallback, useRef, useState } from "react";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  Field,
  MonetaryValue,
  Select,
  SkeletonCard,
  SkeletonLine,
  cn,
} from "@/components/ui";
import {
  type ColumnMapping,
  type ImportCommitResponseDto,
  type ImportPreset,
  type ImportPreviewResponseDto,
  type ImportPreviewRowDto,
  MAX_IMPORT_FILE_BYTES,
} from "@/features/import-export/contracts";
import { ColumnMapperModal } from "@/features/import-export/components/ColumnMapperModal";
import type { AccountDto } from "@/features/ledger/contracts";

interface PresetOption {
  id: ImportPreset;
  title: string;
  subtitle: string;
}

const PRESET_OPTIONS: readonly PresetOption[] = [
  {
    id: "xtb",
    title: "XTB Preset",
    subtitle: ".xlsx / .csv Cash Operations",
  },
  {
    id: "mbank",
    title: "mBank Preset",
    subtitle: "eMakler .csv History",
  },
  {
    id: "universal",
    title: "Universal CSV",
    subtitle: "Idempotent Backup Round-Trip",
  },
  {
    id: "custom",
    title: "Custom Mapper",
    subtitle: "Map Arbitrary CSV Columns",
  },
];

type PreviewFilter = "ALL" | "VALID_NEW" | "DUPLICATE" | "ERROR";

export interface ImportExportViewProps {
  initialAccounts: AccountDto[];
  baseCurrency: string;
}

function formatPreviewTimestamp(iso: string | null): string {
  if (!iso) return "—";
  return iso.slice(0, 16).replace("T", " ");
}

function getRowDetailsNode(row: ImportPreviewRowDto) {
  if (row.status === "ERROR") {
    return (
      <span className="text-danger">
        {row.errors.map((e) => e.message).join(" · ") ||
          "Row validation failed. Excluded from atomic commit."}
      </span>
    );
  }
  if (row.status === "DUPLICATE") {
    return (
      <span className="text-text-muted">
        {row.duplicateReason ??
          "Skipped — deterministic SHA-256 import_hash already exists in ledger"}
      </span>
    );
  }
  const shortHash = row.importHash
    ? `${row.importHash.slice(0, 6)}…${row.importHash.slice(-4)}`
    : "";
  return (
    <span className="ui-tabular text-text">
      {row.type === "SPLIT" ? (
        <>Split {row.splitRatio ?? "—"}:1</>
      ) : (
        <>
          Qty {row.quantity ?? "0"} @{" "}
          <MonetaryValue
            amount={row.unitPrice ?? "0"}
            currency={row.currency ?? undefined}
          />
        </>
      )}
      {shortHash ? (
        <span className="text-text-muted"> · Hash {shortHash}</span>
      ) : null}
    </span>
  );
}

export function ImportExportView({
  initialAccounts,
  baseCurrency,
}: ImportExportViewProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [preset, setPreset] = useState<ImportPreset>("xtb");
  const [defaultAccountId, setDefaultAccountId] = useState<string>(() => {
    const xtbAcc = initialAccounts.find((a) => a.brokerType === "XTB");
    return xtbAcc?.id ?? initialAccounts[0]?.id ?? "";
  });
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [columnMapping, setColumnMapping] = useState<ColumnMapping | undefined>(
    undefined
  );

  const [preview, setPreview] = useState<ImportPreviewResponseDto | null>(null);
  const [commitResult, setCommitResult] =
    useState<ImportCommitResponseDto | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isCommitting, setIsCommitting] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [errorState, setErrorState] = useState<{
    title: string;
    detail: string;
  } | null>(null);

  const [statusFilter, setStatusFilter] = useState<PreviewFilter>("ALL");
  const [mapperOpen, setMapperOpen] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);

  const runPreview = useCallback(
    async (
      file: File,
      nextPreset: ImportPreset,
      nextAccountId: string,
      nextMapping?: ColumnMapping
    ) => {
      setErrorState(null);
      setCommitResult(null);

      if (file.size > MAX_IMPORT_FILE_BYTES) {
        setPreview(null);
        setErrorState({
          title: "413 Payload Too Large — File Rejected",
          detail:
            "Uploaded file exceeds the 5 MB / 10,000 row safety ceiling. Split your broker export and retry.",
        });
        return;
      }

      setIsLoading(true);
      try {
        const formData = new FormData();
        formData.append("file", file);
        formData.append("preset", nextPreset);
        if (nextAccountId) {
          formData.append("defaultAccountId", nextAccountId);
        }
        if (
          nextMapping &&
          Object.values(nextMapping).some((v) => typeof v === "string" && v.length > 0)
        ) {
          formData.append("columnMapping", JSON.stringify(nextMapping));
        }

        const res = await fetch("/api/import/preview", {
          method: "POST",
          body: formData,
        });
        const json = await res.json().catch(() => null);

        if (!res.ok) {
          setPreview(null);
          setErrorState({
            title: `${res.status} ${json?.title ?? "Preview Failed"}`,
            detail:
              json?.detail ?? "Could not parse or validate the uploaded file.",
          });
          return;
        }

        setPreview(json.data as ImportPreviewResponseDto);
        setStatusFilter("ALL");
      } catch {
        setPreview(null);
        setErrorState({
          title: "Network Error",
          detail: "Failed to communicate with the import preview endpoint.",
        });
      } finally {
        setIsLoading(false);
      }
    },
    []
  );

  function handlePresetSelect(nextPreset: ImportPreset) {
    setPreset(nextPreset);
    let nextAccount = defaultAccountId;

    if (nextPreset === "xtb") {
      const match = initialAccounts.find((a) => a.brokerType === "XTB");
      if (match) nextAccount = match.id;
    } else if (nextPreset === "mbank") {
      const match = initialAccounts.find((a) => a.brokerType === "MBANK");
      if (match) nextAccount = match.id;
    }
    setDefaultAccountId(nextAccount);

    if (nextPreset !== "custom") {
      setColumnMapping(undefined);
    }

    if (selectedFile) {
      void runPreview(
        selectedFile,
        nextPreset,
        nextAccount,
        nextPreset === "custom" ? columnMapping : undefined
      );
    }
    if (nextPreset === "custom" && preview) {
      setMapperOpen(true);
    }
  }

  function handleAccountChange(nextAccountId: string) {
    setDefaultAccountId(nextAccountId);
    if (selectedFile) {
      void runPreview(selectedFile, preset, nextAccountId, columnMapping);
    }
  }

  function handleFileChosen(file: File | null) {
    if (!file) return;
    setSelectedFile(file);
    void runPreview(file, preset, defaultAccountId, columnMapping);
  }

  function handleClear() {
    setSelectedFile(null);
    setPreview(null);
    setCommitResult(null);
    setErrorState(null);
    setColumnMapping(undefined);
    setStatusFilter("ALL");
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }

  async function handleCommit() {
    if (!preview || preview.newRows === 0) return;

    const validCandidates = preview.items
      .filter((item) => item.status === "VALID_NEW" && item.candidate !== null)
      .map((item) => ({
        ...item.candidate!,
        rowNumber: item.rowNumber,
      }));

    setIsCommitting(true);
    setErrorState(null);

    try {
      const res = await fetch("/api/import/commit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: validCandidates,
          skippedDuplicateCount: preview.duplicateRows,
          errorCount: preview.errorRows,
        }),
      });
      const json = await res.json().catch(() => null);

      if (!res.ok) {
        setErrorState({
          title: `${res.status} ${json?.title ?? "Import Commit Rejected"}`,
          detail:
            json?.detail ?? "Atomic commit failed and rolled back cleanly.",
        });
        return;
      }

      setCommitResult(json.data as ImportCommitResponseDto);
      setPreview(null);
    } catch {
      setErrorState({
        title: "Network Error",
        detail: "Failed to commit imported transactions.",
      });
    } finally {
      setIsCommitting(false);
    }
  }

  async function handleDownloadUniversalCsv() {
    setIsExporting(true);
    setErrorState(null);
    try {
      const res = await fetch("/api/export/csv");
      if (!res.ok) {
        const json = await res.json().catch(() => null);
        setErrorState({
          title: `${res.status} Export Failed`,
          detail: json?.detail ?? "Could not export transaction history.",
        });
        return;
      }

      const blob = await res.blob();
      if (typeof URL.createObjectURL === "function") {
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = "portfolio-transactions.csv";
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        URL.revokeObjectURL(url);
      }
    } catch {
      setErrorState({
        title: "Network Error",
        detail: "Failed to download Universal CSV export.",
      });
    } finally {
      setIsExporting(false);
    }
  }

  const filteredItems = preview
    ? statusFilter === "ALL"
      ? preview.items
      : preview.items.filter((i) => i.status === statusFilter)
    : [];

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="ui-eyebrow m-0 mb-1">
            Broker Presets · SHA-256 Deduplication · Formula-Safe Export
          </p>
          <h1 className="ui-page-title m-0 text-text">Import &amp; Export</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            onClick={() => setMapperOpen(true)}
            aria-label="Open Custom Column Mapper"
          >
            <SlidersHorizontal className="h-4 w-4" strokeWidth={1.75} />
            <span>Custom Column Mapper</span>
          </Button>
          <Button
            variant="secondary"
            onClick={handleDownloadUniversalCsv}
            isLoading={isExporting}
          >
            <Download className="h-4 w-4" strokeWidth={1.75} />
            <span>Download Universal CSV</span>
          </Button>
        </div>
      </header>

      {/* Step 1: Broker Format Preset & File Selection */}
      <Card aria-labelledby="preset-title">
        <CardHeader>
          <div>
            <CardTitle id="preset-title">1. Broker Format Preset</CardTitle>
            <p className="m-0 mt-1 text-sm text-text-muted">
              Choose a broker preset or custom mapper, select a fallback logical account, and upload a{" "}
              <code className="ui-tabular">.csv</code> or{" "}
              <code className="ui-tabular">.xlsx</code> file (base currency{" "}
              <span className="ui-tabular font-semibold text-text">
                {baseCurrency}
              </span>
              ).
            </p>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {PRESET_OPTIONS.map((opt) => {
              const active = preset === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => handlePresetSelect(opt.id)}
                  className={cn(
                    "min-h-11 rounded-sm border p-3 text-left transition-colors cursor-pointer",
                    active
                      ? "border-primary bg-primary-tint text-text"
                      : "border-border bg-surface-muted text-text hover:border-primary"
                  )}
                >
                  <div className="text-sm font-bold">{opt.title}</div>
                  <div className="mt-0.5 text-xs text-text-muted">
                    {opt.subtitle}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,18rem)_minmax(0,1fr)] md:items-end">
            <Field
              id="import-target-account"
              label="Target Logical Account"
              hint="Used when rows omit account_name (XTB, mBank, Custom)"
            >
              <Select
                id="import-target-account"
                value={defaultAccountId}
                onChange={(e) => handleAccountChange(e.target.value)}
              >
                <option value="">Auto-detect from file / preset</option>
                {initialAccounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name} ({acc.brokerType} · {acc.currency})
                  </option>
                ))}
              </Select>
            </Field>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragOver(true);
              }}
              onDragLeave={() => setIsDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragOver(false);
                const dropped = e.dataTransfer.files?.[0] ?? null;
                handleFileChosen(dropped);
              }}
              className={cn(
                "flex flex-wrap items-center justify-between gap-3 rounded-sm border border-dashed px-4 py-2.5 transition-colors",
                isDragOver
                  ? "border-primary bg-primary-tint"
                  : "border-border bg-bg"
              )}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <FileSpreadsheet
                  className="h-5 w-5 shrink-0 text-primary"
                  strokeWidth={1.75}
                />
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-text">
                    {selectedFile ? selectedFile.name : "Drop .csv or .xlsx here"}
                  </div>
                  <div className="text-xs text-text-muted ui-tabular">
                    {selectedFile
                      ? `${(selectedFile.size / 1024).toFixed(1)} KB`
                      : "Max 5 MB · 10,000 rows"}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <input
                  ref={fileInputRef}
                  id="import-file-input"
                  aria-label="Upload CSV or XLSX file"
                  type="file"
                  accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  className="sr-only"
                  onChange={(e) =>
                    handleFileChosen(e.target.files?.[0] ?? null)
                  }
                />
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload className="h-4 w-4" strokeWidth={1.75} />
                  <span>{selectedFile ? "Replace File" : "Browse File"}</span>
                </Button>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Error State */}
      {errorState ? (
        <div
          role="alert"
          className="rounded-md border border-danger bg-danger-bg p-4 text-danger"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" strokeWidth={1.75} />
            <div className="min-w-0 flex-1">
              <p className="m-0 text-sm font-bold">{errorState.title}</p>
              <p className="m-0 mt-1 text-sm">{errorState.detail}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button variant="primary" size="sm" onClick={handleClear}>
                  Select Smaller / Valid File
                </Button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* Loading State */}
      {isLoading || isCommitting ? (
        <section
          aria-busy="true"
          aria-live="polite"
          className="space-y-2.5 rounded-md border border-border bg-surface p-5"
        >
          <p className="ui-eyebrow m-0">
            {isCommitting
              ? "Replaying lots & committing valid rows atomically…"
              : "Parsing rows, resolving ISINs & computing SHA-256 deduplication hashes…"}
          </p>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <SkeletonCard className="h-20" />
            <SkeletonCard className="h-20" />
            <SkeletonCard className="h-20" />
          </div>
          <SkeletonLine className="h-12" />
          <SkeletonLine className="h-12" />
          <SkeletonLine className="h-12" />
        </section>
      ) : null}

      {/* Commit Success State */}
      {!isLoading && !isCommitting && commitResult ? (
        <Card aria-live="polite" className="border-primary bg-primary-tint">
          <CardContent className="space-y-3">
            <div className="flex items-start gap-2.5">
              <CheckCircle2
                className="mt-0.5 h-5 w-5 shrink-0 text-primary"
                strokeWidth={1.75}
              />
              <div>
                <h2 className="m-0 text-base font-bold text-text">
                  Import Committed Atomically
                </h2>
                <p className="m-0 mt-1 text-sm text-text-muted">
                  Deduplicated by SHA-256{" "}
                  <code className="ui-tabular">import_hash</code> inside
                  PostgreSQL RLS transaction.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <div className="rounded-sm border border-border-subtle bg-surface p-3">
                <p className="ui-eyebrow m-0">Imported</p>
                <p className="ui-tabular m-0 mt-1 text-xl font-bold text-success">
                  {commitResult.importedCount} Rows
                </p>
              </div>
              <div className="rounded-sm border border-border-subtle bg-surface p-3">
                <p className="ui-eyebrow m-0">Duplicates Skipped</p>
                <p className="ui-tabular m-0 mt-1 text-xl font-bold text-warning">
                  {commitResult.skippedDuplicateCount} Skipped
                </p>
              </div>
              <div className="rounded-sm border border-border-subtle bg-surface p-3">
                <p className="ui-eyebrow m-0">Errors Isolated</p>
                <p className="ui-tabular m-0 mt-1 text-xl font-bold text-danger">
                  {commitResult.errorCount} Excluded
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <Link
                href="/ledger"
                className="inline-flex min-h-11 items-center justify-center rounded-sm border border-primary bg-primary px-4 py-2 text-[0.9375rem] font-semibold text-primary-fg no-underline hover:bg-primary-hover"
              >
                View Transaction Ledger
              </Link>
              <Button variant="secondary" onClick={handleClear}>
                Import Another File
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {/* Populated Dry-Run Preview State */}
      {!isLoading && !isCommitting && preview ? (
        <Card aria-labelledby="dryrun-title">
          <CardHeader>
            <div className="min-w-0">
              <CardTitle id="dryrun-title">
                2. Dry-Run Preview:{" "}
                <span className="ui-tabular">{preview.fileName}</span>
              </CardTitle>
              <p className="m-0 mt-1 text-xs text-text-muted">
                No database changes have been made yet. Review row status below before atomic commit.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: "ALL", label: `All (${preview.totalRows})` },
                  { id: "VALID_NEW", label: `New (${preview.newRows})` },
                  { id: "DUPLICATE", label: `Duplicates (${preview.duplicateRows})` },
                  { id: "ERROR", label: `Errors (${preview.errorRows})` },
                ] as const
              ).map((tab) => (
                <Button
                  key={tab.id}
                  size="sm"
                  variant={statusFilter === tab.id ? "primary" : "secondary"}
                  aria-pressed={statusFilter === tab.id}
                  onClick={() => setStatusFilter(tab.id)}
                >
                  {tab.label}
                </Button>
              ))}
            </div>
          </CardHeader>

          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <div className="rounded-sm border border-border-subtle bg-surface-muted p-3">
                <p className="ui-eyebrow m-0">Ready to Import</p>
                <p className="ui-tabular m-0 mt-1 text-xl font-bold text-text">
                  {preview.newRows} New
                </p>
              </div>
              <div className="rounded-sm border border-border-subtle bg-surface-muted p-3">
                <p className="ui-eyebrow m-0">SHA-256 Duplicates</p>
                <p className="ui-tabular m-0 mt-1 text-xl font-bold text-text">
                  {preview.duplicateRows} Skipped
                </p>
              </div>
              <div className="rounded-sm border border-border-subtle bg-surface-muted p-3">
                <p className="ui-eyebrow m-0">Validation Errors</p>
                <p className="ui-tabular m-0 mt-1 text-xl font-bold text-text">
                  {preview.errorRows} Isolated
                </p>
              </div>
            </div>

            <div className="w-full overflow-x-auto rounded-sm border border-border-subtle">
              <table className="w-full border-collapse text-left text-[0.8125rem]">
                <thead>
                  <tr className="border-b border-border bg-surface-muted text-[0.6875rem] font-bold uppercase tracking-[0.05em] text-text-muted">
                    <th scope="col" className="px-2.5 py-2">
                      Row #
                    </th>
                    <th scope="col" className="px-2.5 py-2">
                      Status
                    </th>
                    <th scope="col" className="px-2.5 py-2">
                      Executed
                    </th>
                    <th scope="col" className="px-2.5 py-2">
                      Ticker / Type
                    </th>
                    <th scope="col" className="px-2.5 py-2">
                      Details / Validation Reason
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filteredItems.length === 0 ? (
                    <tr>
                      <td
                        colSpan={5}
                        className="px-3 py-6 text-center text-sm text-text-muted"
                      >
                        No rows match the selected status filter.
                      </td>
                    </tr>
                  ) : (
                    filteredItems.map((row) => (
                      <tr
                        key={`${row.rowNumber}-${row.importHash ?? "err"}`}
                        className="border-b border-border-subtle last:border-b-0"
                      >
                        <td className="ui-tabular whitespace-nowrap px-2.5 py-2.5">
                          Row {row.rowNumber}
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-2.5">
                          {row.status === "VALID_NEW" ? (
                            <Badge variant="ok">+ NEW</Badge>
                          ) : row.status === "DUPLICATE" ? (
                            <Badge variant="warn">≡ DUPLICATE</Badge>
                          ) : (
                            <Badge variant="err">! ERROR</Badge>
                          )}
                        </td>
                        <td className="ui-tabular whitespace-nowrap px-2.5 py-2.5">
                          {formatPreviewTimestamp(row.executedAt)}
                        </td>
                        <td className="ui-tabular whitespace-nowrap px-2.5 py-2.5">
                          {row.ticker ?? "—"} · {row.type ?? "—"}
                        </td>
                        <td className="px-2.5 py-2.5">
                          {getRowDetailsNode(row)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="primary"
                disabled={preview.newRows === 0}
                onClick={handleCommit}
              >
                Commit {preview.newRows} Valid Rows Atomically
              </Button>
              <Button variant="secondary" onClick={() => setMapperOpen(true)}>
                Adjust Column Mapping
              </Button>
              <Button variant="secondary" onClick={handleClear}>
                Clear File
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {/* Empty State */}
      {!isLoading && !isCommitting && !preview && !commitResult && !errorState ? (
        <EmptyState
          icon={<Upload className="h-8 w-8" strokeWidth={1.75} />}
          title="Upload Broker CSV or XLSX File"
          description="Select or drag and drop an XTB (.xlsx/.csv), mBank (.csv), or Universal backup CSV (max 5 MB, 10,000 rows). Exports automatically escape formula-injection prefixes (=, +, -, @)."
          action={
            <>
              <Button
                variant="primary"
                onClick={() => fileInputRef.current?.click()}
              >
                Select Broker File
              </Button>
              <Button
                variant="secondary"
                onClick={handleDownloadUniversalCsv}
                isLoading={isExporting}
              >
                Download Universal CSV
              </Button>
            </>
          }
        />
      ) : null}

      <ColumnMapperModal
        open={mapperOpen}
        onClose={() => setMapperOpen(false)}
        detectedHeaders={preview?.detectedHeaders ?? []}
        initialMapping={
          columnMapping ?? preview?.appliedMapping ?? preview?.suggestedMapping ?? {}
        }
        onApply={(mapping) => {
          setPreset("custom");
          setColumnMapping(mapping);
          if (selectedFile) {
            void runPreview(selectedFile, "custom", defaultAccountId, mapping);
          }
        }}
      />
    </div>
  );
}
