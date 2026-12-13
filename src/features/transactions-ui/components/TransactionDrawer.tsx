"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Drawer } from "@/components/ui/Drawer";
import { Field, Input, Select, Textarea } from "@/components/ui/Input";
import type {
  AccountDto,
  TransactionDto,
} from "@/features/ledger/contracts";
import type { FxRateLookupResponse } from "@/features/market-data/contracts";
import {
  type ApiProblemDetails,
  buildDefaultFormState,
  buildTransactionPayload,
  COMMON_CURRENCIES,
  extractIsoDate,
  type InstrumentOption,
  parseProblemDetails,
  TRANSACTION_TYPES,
  type TransactionFormState,
  validateTransactionForm,
} from "@/features/transactions-ui/types";
import type { TransactionType } from "@/lib/contracts/common";

export interface TransactionDrawerProps {
  open: boolean;
  onClose: () => void;
  mode: "create" | "edit";
  initialTransaction?: TransactionDto | null;
  accounts: AccountDto[];
  instruments: InstrumentOption[];
  baseCurrency?: string;
  onSaved: (transaction: TransactionDto) => void;
}

interface FxPrefillStatus {
  state: "idle" | "loading" | "loaded" | "manual" | "base" | "error";
  message: string;
}

function getTypeDisplayLabel(type: TransactionType): string {
  switch (type) {
    case "BUY":
      return "BUY";
    case "SELL":
      return "SELL";
    case "DIVIDEND":
      return "DIVIDEND";
    case "WHT":
      return "WHT (Tax)";
    case "FEE":
      return "FEE";
    case "SPLIT":
      return "SPLIT";
  }
}

function TransactionDrawerForm({
  onClose,
  mode,
  initialTransaction,
  accounts,
  instruments,
  baseCurrency,
  onSaved,
}: {
  onClose: () => void;
  mode: "create" | "edit";
  initialTransaction?: TransactionDto | null;
  accounts: AccountDto[];
  instruments: InstrumentOption[];
  baseCurrency: string;
  onSaved: (transaction: TransactionDto) => void;
}) {
  const [form, setForm] = useState<TransactionFormState>(() =>
    buildDefaultFormState(
      accounts,
      instruments,
      mode === "edit" ? initialTransaction : null
    )
  );
  const [instrumentSearch, setInstrumentSearch] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<ApiProblemDetails | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [fxManualOverride, setFxManualOverride] = useState<boolean>(
    mode === "edit"
  );
  const [fxReloadToken, setFxReloadToken] = useState(0);
  const [fxStatus, setFxStatus] = useState<FxPrefillStatus>(() => {
    if (mode === "edit") {
      return {
        state: "manual",
        message: "Loaded from existing ledger entry (click NBP to refresh).",
      };
    }
    const defaultCurrency = instruments[0]?.currency ?? baseCurrency;
    if (defaultCurrency.toUpperCase() === baseCurrency.toUpperCase()) {
      return {
        state: "base",
        message: `Base currency (${baseCurrency}) — fixed at 1.0000`,
      };
    }
    return { state: "idle", message: "" };
  });

  const fxRequestIdRef = useRef(0);
  const executedDate = extractIsoDate(form.executedAt);
  const upperCurrency = form.currency.trim().toUpperCase();
  const isBaseCurrency = upperCurrency === baseCurrency.toUpperCase();

  // Auto-prefill historical NBP FX rate when currency != baseCurrency and not manually overridden
  useEffect(() => {
    if (form.type === "SPLIT" || fxManualOverride || isBaseCurrency) return;
    if (!executedDate || !/^[A-Z]{3}$/.test(upperCurrency)) return;

    let cancelled = false;
    const reqId = ++fxRequestIdRef.current;

    const runLookup = async () => {
      try {
        const params = new URLSearchParams({
          currency: upperCurrency,
          date: executedDate,
        });
        const response = await fetch(`/api/fx?${params.toString()}`, {
          method: "GET",
          headers: { Accept: "application/json" },
        });

        if (cancelled || reqId !== fxRequestIdRef.current) return;

        if (!response.ok) {
          setFxStatus({
            state: "error",
            message: `Could not auto-fetch NBP rate for ${upperCurrency} on ${executedDate}. Enter rate manually.`,
          });
          return;
        }

        const data = (await response.json()) as FxRateLookupResponse;
        if (cancelled || reqId !== fxRequestIdRef.current) return;

        setForm((prev) => ({ ...prev, fxRateToBase: data.rate }));
        setFieldErrors((prev) => {
          if (!prev.fxRateToBase) return prev;
          const next = { ...prev };
          delete next.fxRateToBase;
          return next;
        });

        const fallbackNote = data.isFallbackDate
          ? ` (preceding NBP business day for ${data.requestedDate})`
          : "";
        setFxStatus({
          state: "loaded",
          message: `NBP rate from ${data.rateDate}${fallbackNote}`,
        });
      } catch {
        if (cancelled || reqId !== fxRequestIdRef.current) return;
        setFxStatus({
          state: "error",
          message: "FX lookup unavailable. Enter FX rate manually.",
        });
      }
    };

    void runLookup();
    return () => {
      cancelled = true;
    };
  }, [
    form.type,
    upperCurrency,
    executedDate,
    isBaseCurrency,
    fxManualOverride,
    fxReloadToken,
  ]);

  const filteredInstruments = useMemo(() => {
    const query = instrumentSearch.trim().toLowerCase();
    if (!query) return instruments;
    return instruments.filter((inst) => {
      return (
        inst.ticker.toLowerCase().includes(query) ||
        inst.name.toLowerCase().includes(query) ||
        (inst.isin?.toLowerCase().includes(query) ?? false) ||
        inst.mic.toLowerCase().includes(query)
      );
    });
  }, [instruments, instrumentSearch]);

  const updateField = <K extends keyof TransactionFormState>(
    key: K,
    value: TransactionFormState[K]
  ) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setServerError(null);
  };

  const handleInstrumentChange = (instrumentId: string) => {
    const matched = instruments.find((i) => i.id === instrumentId);
    const nextCurrency = (matched?.currency ?? form.currency).toUpperCase();
    const nextIsBase = nextCurrency === baseCurrency.toUpperCase();

    setForm((prev) => ({
      ...prev,
      instrumentId,
      currency: nextCurrency,
      fxRateToBase: nextIsBase ? "1.0000" : prev.fxRateToBase,
    }));
    if (matched) {
      setFxManualOverride(false);
      setFxStatus(
        nextIsBase
          ? {
              state: "base",
              message: `Base currency (${baseCurrency}) — fixed at 1.0000`,
            }
          : {
              state: "loading",
              message: `Fetching NBP ${nextCurrency}→${baseCurrency} rate...`,
            }
      );
    }
    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next.instrumentId;
      delete next.currency;
      return next;
    });
    setServerError(null);
  };

  const handleInstrumentSearchChange = (nextQuery: string) => {
    setInstrumentSearch(nextQuery);
    const normalized = nextQuery.trim().toLowerCase();
    const matches = normalized
      ? instruments.filter(
          (inst) =>
            inst.ticker.toLowerCase().includes(normalized) ||
            inst.name.toLowerCase().includes(normalized) ||
            (inst.isin?.toLowerCase().includes(normalized) ?? false) ||
            inst.mic.toLowerCase().includes(normalized)
        )
      : instruments;

    if (matches.length === 0) {
      updateField("instrumentId", "");
      return;
    }

    const stillVisible = matches.some((inst) => inst.id === form.instrumentId);
    if (!stillVisible) {
      handleInstrumentChange(matches[0]!.id);
    }
  };

  const handleTypeChange = (nextType: TransactionType) => {
    setForm((prev) => ({
      ...prev,
      type: nextType,
      fee:
        nextType === "WHT" || nextType === "FEE" || nextType === "SPLIT"
          ? "0"
          : prev.fee,
    }));
    setFieldErrors({});
    setServerError(null);
  };

  const handleCurrencyChange = (nextCurrency: string) => {
    const upper = nextCurrency.toUpperCase();
    const nextIsBase = upper === baseCurrency.toUpperCase();
    setFxManualOverride(false);
    setForm((prev) => ({
      ...prev,
      currency: upper,
      fxRateToBase: nextIsBase ? "1.0000" : prev.fxRateToBase,
    }));
    setFxStatus(
      nextIsBase
        ? {
            state: "base",
            message: `Base currency (${baseCurrency}) — fixed at 1.0000`,
          }
        : {
            state: "loading",
            message: `Fetching NBP ${upper}→${baseCurrency} rate...`,
          }
    );
    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next.currency;
      return next;
    });
    setServerError(null);
  };

  const handleExecutedAtChange = (nextVal: string) => {
    if (mode === "create") {
      setFxManualOverride(false);
    }
    updateField("executedAt", nextVal);
  };

  const handleFxManualChange = (nextRate: string) => {
    setFxManualOverride(true);
    updateField("fxRateToBase", nextRate);
    setFxStatus({
      state: "manual",
      message: "Manual FX override active.",
    });
  };

  const handleRefetchNbp = () => {
    if (!executedDate || isBaseCurrency) return;
    setFxManualOverride(false);
    setFxStatus({
      state: "loading",
      message: `Fetching NBP ${upperCurrency}→${baseCurrency} rate for ${executedDate}...`,
    });
    setFxReloadToken((n) => n + 1);
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) return;

    const validationErrors = validateTransactionForm(form);
    if (Object.keys(validationErrors).length > 0) {
      setFieldErrors(validationErrors);
      return;
    }

    setIsSubmitting(true);
    setServerError(null);

    try {
      const payload = buildTransactionPayload(form);
      const url =
        mode === "edit" && initialTransaction
          ? `/api/transactions/${initialTransaction.id}`
          : "/api/transactions";
      const method = mode === "edit" ? "PATCH" : "POST";

      const response = await fetch(url, {
        method,
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const problem = await parseProblemDetails(response);
        setServerError(problem);

        if (problem.errors && problem.errors.length > 0) {
          const mapped: Record<string, string> = {};
          for (const err of problem.errors) {
            const key = err.pointer.replace(/^\/+/, "");
            if (key) mapped[key] = err.message;
          }
          if (Object.keys(mapped).length > 0) {
            setFieldErrors(mapped);
          }
        }
        return;
      }

      const json = (await response.json()) as { ok: true; data: TransactionDto };
      onSaved(json.data);
      onClose();
    } catch {
      setServerError({
        status: 0,
        code: "NETWORK_ERROR",
        title: "Network Error",
        detail: "Could not reach the server. Check your connection and try again.",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const isBuyOrSell = form.type === "BUY" || form.type === "SELL";
  const isSplit = form.type === "SPLIT";
  const isCashflow =
    form.type === "DIVIDEND" || form.type === "WHT" || form.type === "FEE";

  const priceFieldLabel = isBuyOrSell
    ? `Unit Price (${form.currency || "CCY"})`
    : form.type === "DIVIDEND"
      ? `Gross Dividend Amount (${form.currency || "CCY"})`
      : form.type === "WHT"
        ? `Withholding Tax Amount (${form.currency || "CCY"})`
        : `Fee Amount (${form.currency || "CCY"})`;

  return (
    <form onSubmit={handleSubmit} className="grid gap-3.5" noValidate>
      {serverError ? (
        <div
          role="alert"
          className="rounded-md border border-danger bg-danger-bg p-3.5 text-sm text-danger"
        >
          <p className="m-0 font-bold">
            {serverError.status > 0 ? `${serverError.status} ` : ""}
            {serverError.title} —{" "}
            <span className="ui-tabular">{serverError.code}</span>
          </p>
          <p className="mt-1 mb-0">{serverError.detail}</p>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field id="tx-type" label="Type" error={fieldErrors.type}>
          <Select
            id="tx-type"
            value={form.type}
            onChange={(e) => handleTypeChange(e.target.value as TransactionType)}
            hasError={Boolean(fieldErrors.type)}
            aria-describedby={fieldErrors.type ? "tx-type-error" : undefined}
          >
            {TRANSACTION_TYPES.map((txType) => (
              <option key={txType} value={txType}>
                {getTypeDisplayLabel(txType)}
              </option>
            ))}
          </Select>
        </Field>

        <Field
          id="tx-account"
          label="Logical Account"
          error={fieldErrors.accountId}
        >
          <Select
            id="tx-account"
            value={form.accountId}
            onChange={(e) => updateField("accountId", e.target.value)}
            hasError={Boolean(fieldErrors.accountId)}
            aria-describedby={
              fieldErrors.accountId ? "tx-account-error" : undefined
            }
          >
            {accounts.length === 0 ? (
              <option value="">No accounts available</option>
            ) : null}
            {accounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.name} ({account.brokerType})
              </option>
            ))}
          </Select>
        </Field>
      </div>

      <Field
        id="tx-instrument-search"
        label="Filter Instruments (Ticker / ISIN)"
        hint="Quickly narrow the Global Instrument Dictionary below."
      >
        <Input
          id="tx-instrument-search"
          type="search"
          value={instrumentSearch}
          onChange={(e) => handleInstrumentSearchChange(e.target.value)}
          placeholder="Search MSFT, VWCE, CDR.WA, IE00..."
        />
      </Field>

      <Field
        id="tx-instrument"
        label="Instrument (Ticker / ISIN)"
        error={fieldErrors.instrumentId}
      >
        <Select
          id="tx-instrument"
          value={form.instrumentId}
          onChange={(e) => handleInstrumentChange(e.target.value)}
          hasError={Boolean(fieldErrors.instrumentId)}
          aria-describedby={
            fieldErrors.instrumentId ? "tx-instrument-error" : undefined
          }
        >
          {filteredInstruments.length === 0 ? (
            <option value="">No matching instruments</option>
          ) : null}
          {filteredInstruments.map((inst) => (
            <option key={inst.id} value={inst.id}>
              {inst.ticker} · {inst.mic} — {inst.name}
              {inst.isin ? ` (${inst.isin})` : ""}
            </option>
          ))}
        </Select>
      </Field>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field
          id="tx-executed-at"
          label="Executed (UTC)"
          error={fieldErrors.executedAt}
        >
          <Input
            id="tx-executed-at"
            type="datetime-local"
            tabular
            value={form.executedAt}
            onChange={(e) => handleExecutedAtChange(e.target.value)}
            hasError={Boolean(fieldErrors.executedAt)}
            aria-describedby={
              fieldErrors.executedAt ? "tx-executed-at-error" : undefined
            }
          />
        </Field>

        <Field id="tx-currency" label="Currency" error={fieldErrors.currency}>
          <Select
            id="tx-currency"
            value={form.currency}
            onChange={(e) => handleCurrencyChange(e.target.value)}
            hasError={Boolean(fieldErrors.currency)}
            aria-describedby={
              fieldErrors.currency ? "tx-currency-error" : undefined
            }
          >
            {!COMMON_CURRENCIES.includes(
              form.currency as (typeof COMMON_CURRENCIES)[number]
            ) && form.currency ? (
              <option value={form.currency}>{form.currency}</option>
            ) : null}
            {COMMON_CURRENCIES.map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </Select>
        </Field>
      </div>

      {isSplit ? (
        <Field
          id="tx-split-ratio"
          label="Split Ratio (e.g. 4 for 4:1)"
          hint="Multiplies open share quantity while keeping total native and PLN cost basis unchanged."
          error={fieldErrors.splitRatio}
        >
          <Input
            id="tx-split-ratio"
            type="text"
            inputMode="decimal"
            tabular
            placeholder="4"
            value={form.splitRatio}
            onChange={(e) => updateField("splitRatio", e.target.value)}
            hasError={Boolean(fieldErrors.splitRatio)}
            aria-describedby={
              fieldErrors.splitRatio ? "tx-split-ratio-error" : undefined
            }
          />
        </Field>
      ) : null}

      {isBuyOrSell ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field
            id="tx-quantity"
            label="Quantity (up to 10 dec)"
            error={fieldErrors.quantity}
          >
            <Input
              id="tx-quantity"
              type="text"
              inputMode="decimal"
              tabular
              placeholder="0.12345678"
              value={form.quantity}
              onChange={(e) => updateField("quantity", e.target.value)}
              hasError={Boolean(fieldErrors.quantity)}
              aria-describedby={
                fieldErrors.quantity ? "tx-quantity-error" : undefined
              }
            />
          </Field>

          <Field
            id="tx-unit-price"
            label={priceFieldLabel}
            error={fieldErrors.unitPrice}
          >
            <Input
              id="tx-unit-price"
              type="text"
              inputMode="decimal"
              tabular
              placeholder="100.00"
              value={form.unitPrice}
              onChange={(e) => updateField("unitPrice", e.target.value)}
              hasError={Boolean(fieldErrors.unitPrice)}
              aria-describedby={
                fieldErrors.unitPrice ? "tx-unit-price-error" : undefined
              }
            />
          </Field>
        </div>
      ) : null}

      {isCashflow ? (
        <Field
          id="tx-unit-price"
          label={priceFieldLabel}
          error={fieldErrors.unitPrice}
        >
          <Input
            id="tx-unit-price"
            type="text"
            inputMode="decimal"
            tabular
            placeholder="22.40"
            value={form.unitPrice}
            onChange={(e) => updateField("unitPrice", e.target.value)}
            hasError={Boolean(fieldErrors.unitPrice)}
            aria-describedby={
              fieldErrors.unitPrice ? "tx-unit-price-error" : undefined
            }
          />
        </Field>
      ) : null}

      {!isSplit ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <Field
              id="tx-fx-rate"
              label={`FX Rate → ${baseCurrency} (NBP Prefill)`}
              error={fieldErrors.fxRateToBase}
            >
              <div className="flex gap-2">
                <Input
                  id="tx-fx-rate"
                  type="text"
                  inputMode="decimal"
                  tabular
                  placeholder="4.0000"
                  value={form.fxRateToBase}
                  onChange={(e) => handleFxManualChange(e.target.value)}
                  hasError={Boolean(fieldErrors.fxRateToBase)}
                  aria-describedby={
                    fieldErrors.fxRateToBase
                      ? "tx-fx-rate-error"
                      : "tx-fx-status"
                  }
                />
                {!isBaseCurrency ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={fxStatus.state === "loading" || !executedDate}
                    onClick={handleRefetchNbp}
                    aria-label="Fetch NBP FX rate"
                  >
                    NBP
                  </Button>
                ) : null}
              </div>
            </Field>
            {fxStatus.message ? (
              <p
                id="tx-fx-status"
                role="status"
                aria-live="polite"
                className={
                  fxStatus.state === "error"
                    ? "mt-1 text-xs font-semibold text-warning"
                    : "mt-1 text-xs text-text-muted"
                }
              >
                {fxStatus.message}
              </p>
            ) : null}
          </div>

          {isBuyOrSell || form.type === "DIVIDEND" ? (
            <Field
              id="tx-fee"
              label={`Commission / Fee (${form.currency || "CCY"})`}
              error={fieldErrors.fee}
            >
              <Input
                id="tx-fee"
                type="text"
                inputMode="decimal"
                tabular
                placeholder="0.00"
                value={form.fee}
                onChange={(e) => updateField("fee", e.target.value)}
                hasError={Boolean(fieldErrors.fee)}
                aria-describedby={fieldErrors.fee ? "tx-fee-error" : undefined}
              />
            </Field>
          ) : null}
        </div>
      ) : null}

      <Field id="tx-notes" label="Notes (optional)" error={fieldErrors.notes}>
        <Textarea
          id="tx-notes"
          rows={2}
          value={form.notes}
          onChange={(e) => updateField("notes", e.target.value)}
          placeholder="Broker reference, dividend note, or corporate action details..."
        />
      </Field>

      <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-border-subtle pt-4">
        <Button type="submit" variant="primary" isLoading={isSubmitting}>
          {mode === "edit" ? "Update Transaction" : "Save to Ledger"}
        </Button>
        <Button
          type="button"
          variant="secondary"
          onClick={onClose}
          disabled={isSubmitting}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}

export function TransactionDrawer({
  open,
  onClose,
  mode,
  initialTransaction,
  accounts,
  instruments,
  baseCurrency = "PLN",
  onSaved,
}: TransactionDrawerProps) {
  const formKey = `${mode}:${initialTransaction?.id ?? "new"}`;

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={mode === "edit" ? "Edit Transaction" : "Record Transaction"}
      subtitle={
        mode === "edit"
          ? "Updating a lot replays chronological cost basis and oversell invariants."
          : "All calculations run in fixed-point decimal precision (up to 10 decimals)."
      }
    >
      {open ? (
        <TransactionDrawerForm
          key={formKey}
          onClose={onClose}
          mode={mode}
          initialTransaction={initialTransaction}
          accounts={accounts}
          instruments={instruments}
          baseCurrency={baseCurrency}
          onSaved={onSaved}
        />
      ) : null}
    </Drawer>
  );
}
