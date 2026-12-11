"use client";

import React, { useState } from "react";
import { Button, Field, Modal, Select } from "@/components/ui";
import type { ColumnMapping } from "@/features/import-export/contracts";

interface MapperFieldDef {
  key: keyof ColumnMapping;
  label: string;
  requiredHint?: string;
}

const MAPPER_FIELDS: readonly MapperFieldDef[] = [
  { key: "executedAt", label: "Executed Timestamp", requiredHint: "Required" },
  { key: "symbol", label: "Ticker / Symbol", requiredHint: "Ticker or ISIN" },
  { key: "isin", label: "ISIN (Optional)" },
  { key: "mic", label: "Exchange MIC (Optional)" },
  { key: "type", label: "Transaction Type", requiredHint: "Required" },
  { key: "quantity", label: "Quantity / Volume" },
  { key: "unitPrice", label: "Unit Price" },
  { key: "amount", label: "Cash Amount (Dividends/Fees)" },
  { key: "currency", label: "Currency (ISO-4217)" },
  { key: "fxRateToBase", label: "FX Rate to Base" },
  { key: "fee", label: "Fee / Commission" },
  { key: "splitRatio", label: "Split Ratio (SPLIT only)" },
  { key: "accountName", label: "Account Name (Optional)" },
  { key: "notes", label: "Notes / Comment (Optional)" },
];

export interface ColumnMapperModalProps {
  open: boolean;
  onClose: () => void;
  detectedHeaders: string[];
  initialMapping: ColumnMapping;
  onApply: (mapping: ColumnMapping) => void;
}

function ColumnMapperForm({
  detectedHeaders,
  initialMapping,
  onClose,
  onApply,
}: {
  detectedHeaders: string[];
  initialMapping: ColumnMapping;
  onClose: () => void;
  onApply: (mapping: ColumnMapping) => void;
}) {
  const [draft, setDraft] = useState<ColumnMapping>(initialMapping);

  function handleChange(field: keyof ColumnMapping, value: string) {
    setDraft((prev) => ({
      ...prev,
      [field]: value.trim() ? value : undefined,
    }));
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    onApply(draft);
    onClose();
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {MAPPER_FIELDS.map((field) => {
          const selectId = `col-map-${field.key}`;
          return (
            <Field
              key={field.key}
              id={selectId}
              label={field.label}
              hint={field.requiredHint}
            >
              <Select
                id={selectId}
                aria-label={`Map ${field.label}`}
                value={draft[field.key] ?? ""}
                onChange={(e) => handleChange(field.key, e.target.value)}
              >
                <option value="">— Unmapped —</option>
                {detectedHeaders.map((header) => (
                  <option key={header} value={header}>
                    {header}
                  </option>
                ))}
              </Select>
            </Field>
          );
        })}
      </div>

      <div className="flex flex-wrap justify-end gap-2 border-t border-border-subtle pt-3">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary">
          Run Dry-Run Preview
        </Button>
      </div>
    </form>
  );
}

export function ColumnMapperModal({
  open,
  onClose,
  detectedHeaders,
  initialMapping,
  onApply,
}: ColumnMapperModalProps) {
  const formKey = `${detectedHeaders.join("|")}:${JSON.stringify(initialMapping)}`;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Interactive Column Mapper"
      description="Map arbitrary CSV or XLSX column headers to canonical ledger fields when broker export headers change."
      className="max-h-[85dvh] max-w-[38rem] overflow-y-auto"
    >
      {detectedHeaders.length === 0 ? (
        <div className="space-y-4">
          <p className="m-0 rounded-sm border border-border-subtle bg-surface-muted p-3 text-sm text-text-muted">
            Upload a <code className="ui-tabular">.csv</code> or{" "}
            <code className="ui-tabular">.xlsx</code> file first so column
            headers can be detected automatically.
          </p>
          <div className="flex justify-end">
            <Button variant="primary" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      ) : (
        <ColumnMapperForm
          key={formKey}
          detectedHeaders={detectedHeaders}
          initialMapping={initialMapping}
          onClose={onClose}
          onApply={onApply}
        />
      )}
    </Modal>
  );
}
