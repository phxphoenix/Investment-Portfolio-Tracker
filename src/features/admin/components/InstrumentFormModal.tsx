"use client";

import React, { useState } from "react";
import { Button, Field, Input, Modal, Select } from "@/components/ui";
import type { AdminInstrumentDto } from "@/features/admin/contracts";

const ASSET_CLASSES = [
  "ETF",
  "STOCK",
  "CRYPTO",
  "BOND",
  "COMMODITY",
  "CASH",
] as const;

const MICS = ["XWAR", "XETR", "XLON", "XNYS", "XNAS", "CRYPTO"] as const;

export interface InstrumentFormModalProps {
  open: boolean;
  onClose: () => void;
  instrument: AdminInstrumentDto | null;
  onSaved: () => Promise<void> | void;
}

function InstrumentFormContent({
  instrument,
  onClose,
  onSaved,
}: Omit<InstrumentFormModalProps, "open">) {
  const isEditing = instrument !== null;

  const [ticker, setTicker] = useState(instrument?.ticker ?? "");
  const [mic, setMic] = useState<(typeof MICS)[number]>(
    instrument?.mic ?? "XETR"
  );
  const [isin, setIsin] = useState(instrument?.isin ?? "");
  const [name, setName] = useState(instrument?.name ?? "");
  const [assetClass, setAssetClass] = useState<(typeof ASSET_CLASSES)[number]>(
    instrument?.assetClass ?? "ETF"
  );
  const [listingCountry, setListingCountry] = useState(
    instrument?.listingCountry ?? "DE"
  );
  const [exposureRegion, setExposureRegion] = useState(
    instrument?.exposureRegion ?? "Global"
  );
  const [currency, setCurrency] = useState(instrument?.currency ?? "EUR");
  const [isActive, setIsActive] = useState(instrument?.isActive ?? true);
  const [verified, setVerified] = useState(instrument?.verified ?? true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);

    try {
      const payload = {
        ticker: ticker.trim().toUpperCase(),
        mic,
        isin: isin.trim() === "" ? null : isin.trim().toUpperCase(),
        name: name.trim(),
        assetClass,
        listingCountry: listingCountry.trim(),
        exposureRegion: exposureRegion.trim(),
        currency: currency.trim().toUpperCase(),
        isActive,
        verified,
      };

      const url = isEditing
        ? `/api/admin/instruments/${instrument.id}`
        : "/api/admin/instruments";
      const method = isEditing ? "PATCH" : "POST";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          detail?: string;
        } | null;
        throw new Error(body?.detail ?? `Request failed (${res.status})`);
      }

      await onSaved();
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to save instrument"
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      {error ? (
        <div
          role="alert"
          className="rounded-sm border border-danger bg-danger-bg px-3 py-2 text-sm font-medium text-danger"
        >
          {error}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field id="inst-ticker" label="Ticker">
          <Input
            id="inst-ticker"
            value={ticker}
            onChange={(e) => setTicker(e.target.value)}
            placeholder="VWCE.DE"
            tabular
            required
          />
        </Field>

        <Field id="inst-mic" label="Market MIC">
          <Select
            id="inst-mic"
            value={mic}
            onChange={(e) => setMic(e.target.value as (typeof MICS)[number])}
          >
            {MICS.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </Select>
        </Field>
      </div>

      <Field id="inst-name" label="Instrument Name">
        <Input
          id="inst-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Vanguard FTSE All-World UCITS ETF"
          required
        />
      </Field>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field id="inst-isin" label="ISIN (optional)">
          <Input
            id="inst-isin"
            value={isin}
            onChange={(e) => setIsin(e.target.value)}
            placeholder="IE00BK5BQT80"
            tabular
          />
        </Field>

        <Field id="inst-asset-class" label="Asset Class">
          <Select
            id="inst-asset-class"
            value={assetClass}
            onChange={(e) =>
              setAssetClass(e.target.value as (typeof ASSET_CLASSES)[number])
            }
          >
            {ASSET_CLASSES.map((ac) => (
              <option key={ac} value={ac}>
                {ac}
              </option>
            ))}
          </Select>
        </Field>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field id="inst-listing" label="Listing Country">
          <Input
            id="inst-listing"
            value={listingCountry}
            onChange={(e) => setListingCountry(e.target.value)}
            placeholder="DE"
            required
          />
        </Field>

        <Field id="inst-exposure" label="Exposure Region">
          <Input
            id="inst-exposure"
            value={exposureRegion}
            onChange={(e) => setExposureRegion(e.target.value)}
            placeholder="Global"
            required
          />
        </Field>

        <Field id="inst-currency" label="Currency">
          <Input
            id="inst-currency"
            value={currency}
            onChange={(e) => setCurrency(e.target.value)}
            placeholder="EUR"
            maxLength={3}
            tabular
            required
          />
        </Field>
      </div>

      <div className="flex flex-wrap items-center gap-5 pt-1">
        <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium text-text">
          <input
            type="checkbox"
            checked={isActive}
            onChange={(e) => setIsActive(e.target.checked)}
            className="h-4 w-4 rounded-sm border border-border accent-primary"
          />
          Active (uncheck to mark delisted)
        </label>

        <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium text-text">
          <input
            type="checkbox"
            checked={verified}
            onChange={(e) => setVerified(e.target.checked)}
            className="h-4 w-4 rounded-sm border border-border accent-primary"
          />
          Verified metadata
        </label>
      </div>

      <div className="flex flex-wrap justify-end gap-2 pt-2">
        <Button variant="secondary" onClick={onClose} disabled={submitting}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" isLoading={submitting}>
          {isEditing ? "Save & Log Audit Entry" : "Create & Log Audit Entry"}
        </Button>
      </div>
    </form>
  );
}

export function InstrumentFormModal({
  open,
  onClose,
  instrument,
  onSaved,
}: InstrumentFormModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        instrument
          ? `Edit Instrument (${instrument.ticker})`
          : "Add Global Instrument"
      }
      description="Changes apply to the global catalog and are recorded in admin_audit_logs."
      className="max-w-[34rem]"
    >
      {open ? (
        <InstrumentFormContent
          key={instrument?.id ?? "new"}
          instrument={instrument}
          onClose={onClose}
          onSaved={onSaved}
        />
      ) : null}
    </Modal>
  );
}
