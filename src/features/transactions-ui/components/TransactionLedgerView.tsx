"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input, Select } from "@/components/ui/Input";
import type {
  AccountDto,
  TransactionDto,
} from "@/features/ledger/contracts";
import { DeleteTransactionModal } from "@/features/transactions-ui/components/DeleteTransactionModal";
import {
  LedgerTable,
  LedgerTableSkeleton,
} from "@/features/transactions-ui/components/LedgerTable";
import { TransactionDrawer } from "@/features/transactions-ui/components/TransactionDrawer";
import {
  type ApiProblemDetails,
  type InstrumentOption,
  type LedgerFilters,
  type LedgerListResponse,
  parseProblemDetails,
  TRANSACTION_TYPES,
} from "@/features/transactions-ui/types";
import type { TransactionType } from "@/lib/contracts/common";

export interface TransactionLedgerViewProps {
  initialTransactions: TransactionDto[];
  initialNextCursor: string | null;
  initialHasMore: boolean;
  accounts: AccountDto[];
  instruments: InstrumentOption[];
  baseCurrency?: string;
  initialError?: string | null;
}

const DEFAULT_FILTERS: LedgerFilters = {
  accountId: "all",
  type: "ALL",
  q: "",
  from: "",
  to: "",
};

function buildQueryParams(
  filters: LedgerFilters,
  cursor?: string | null
): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.accountId && filters.accountId !== "all") {
    params.set("accountId", filters.accountId);
  }
  if (filters.type !== "ALL") {
    params.set("type", filters.type);
  }
  if (filters.q.trim()) {
    params.set("q", filters.q.trim());
  }
  if (filters.from) {
    params.set("from", filters.from);
  }
  if (filters.to) {
    params.set("to", filters.to);
  }
  if (cursor) {
    params.set("cursor", cursor);
  }
  params.set("limit", "50");
  return params;
}

export function TransactionLedgerView({
  initialTransactions,
  initialNextCursor,
  initialHasMore,
  accounts,
  instruments,
  baseCurrency = "PLN",
  initialError = null,
}: TransactionLedgerViewProps) {
  const [transactions, setTransactions] =
    useState<TransactionDto[]>(initialTransactions);
  const [nextCursor, setNextCursor] = useState<string | null>(initialNextCursor);
  const [hasMore, setHasMore] = useState<boolean>(initialHasMore);
  const [filters, setFilters] = useState<LedgerFilters>(DEFAULT_FILTERS);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);
  const [error, setError] = useState<ApiProblemDetails | null>(
    initialError
      ? {
          status: 500,
          code: "INITIAL_LOAD_ERROR",
          title: "Could Not Load Ledger",
          detail: initialError,
        }
      : null
  );

  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [drawerMode, setDrawerMode] = useState<"create" | "edit">("create");
  const [editingTx, setEditingTx] = useState<TransactionDto | null>(null);
  const [deletingTx, setDeletingTx] = useState<TransactionDto | null>(null);

  const isFirstRenderRef = useRef(true);
  const requestSeqRef = useRef(0);

  const hasActiveFilters =
    filters.accountId !== "all" ||
    filters.type !== "ALL" ||
    filters.q.trim() !== "" ||
    filters.from !== "" ||
    filters.to !== "";

  const fetchTransactions = useCallback(
    async (
      activeFilters: LedgerFilters,
      options?: { cursor?: string | null; append?: boolean }
    ) => {
      const seq = ++requestSeqRef.current;
      const append = options?.append ?? false;

      if (append) {
        setIsLoadingMore(true);
      } else {
        setIsLoading(true);
      }
      setError(null);

      try {
        const params = buildQueryParams(activeFilters, options?.cursor);
        const response = await fetch(`/api/transactions?${params.toString()}`, {
          method: "GET",
          headers: { Accept: "application/json" },
        });

        if (seq !== requestSeqRef.current) return;

        if (!response.ok) {
          const problem = await parseProblemDetails(response);
          setError(problem);
          return;
        }

        const json = (await response.json()) as {
          ok: true;
          data: LedgerListResponse;
        };
        if (seq !== requestSeqRef.current) return;

        setTransactions((prev) =>
          append ? [...prev, ...json.data.items] : json.data.items
        );
        setNextCursor(json.data.nextCursor);
        setHasMore(json.data.hasMore);
      } catch {
        if (seq !== requestSeqRef.current) return;
        setError({
          status: 0,
          code: "NETWORK_ERROR",
          title: "Network Error",
          detail:
            "Unable to fetch transactions. Check your network connection and retry.",
        });
      } finally {
        if (seq === requestSeqRef.current) {
          setIsLoading(false);
          setIsLoadingMore(false);
        }
      }
    },
    []
  );

  // Trigger refetch when filters change (skip initial hydration render)
  useEffect(() => {
    if (isFirstRenderRef.current) {
      isFirstRenderRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      void fetchTransactions(filters, { append: false });
    }, 180);
    return () => window.clearTimeout(timer);
  }, [filters, fetchTransactions]);

  const openCreateDrawer = () => {
    setEditingTx(null);
    setDrawerMode("create");
    setDrawerOpen(true);
  };

  const openEditDrawer = (tx: TransactionDto) => {
    setEditingTx(tx);
    setDrawerMode("edit");
    setDrawerOpen(true);
  };

  const handleSaved = (savedTx: TransactionDto) => {
    setTransactions((prev) => {
      const exists = prev.some((item) => item.id === savedTx.id);
      if (exists) {
        return prev.map((item) => (item.id === savedTx.id ? savedTx : item));
      }
      return [savedTx, ...prev];
    });
    void fetchTransactions(filters, { append: false });
  };

  const handleDeleted = (deletedId: string) => {
    setTransactions((prev) => prev.filter((item) => item.id !== deletedId));
    void fetchTransactions(filters, { append: false });
  };

  const handleResetFilters = () => {
    setFilters(DEFAULT_FILTERS);
  };

  const handleLoadMore = () => {
    if (!hasMore || !nextCursor || isLoadingMore) return;
    void fetchTransactions(filters, { cursor: nextCursor, append: true });
  };

  return (
    <div className="grid gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="m-0 mb-0.5 text-xs font-bold tracking-[0.05em] text-text-muted uppercase">
            Immutable Multi-Lot Journal · Fixed-Point Decimal Engine
          </p>
          <h1 className="m-0 text-2xl font-bold tracking-[-0.025em] text-text">
            Transaction Ledger
          </h1>
        </div>
        <Button variant="primary" onClick={openCreateDrawer}>
          + Record Transaction
        </Button>
      </header>

      <section
        aria-label="Ledger filters"
        className="rounded-md border border-border bg-surface p-3.5"
      >
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-5">
          <div>
            <label
              htmlFor="ledger-filter-account"
              className="mb-1 block text-xs font-bold tracking-[0.04em] text-text-muted uppercase"
            >
              Account
            </label>
            <Select
              id="ledger-filter-account"
              value={filters.accountId}
              onChange={(e) =>
                setFilters((prev) => ({ ...prev, accountId: e.target.value }))
              }
            >
              <option value="all">All accounts</option>
              {accounts.map((acct) => (
                <option key={acct.id} value={acct.id}>
                  {acct.name} ({acct.brokerType})
                </option>
              ))}
            </Select>
          </div>

          <div>
            <label
              htmlFor="ledger-filter-type"
              className="mb-1 block text-xs font-bold tracking-[0.04em] text-text-muted uppercase"
            >
              Type
            </label>
            <Select
              id="ledger-filter-type"
              value={filters.type}
              onChange={(e) =>
                setFilters((prev) => ({
                  ...prev,
                  type: e.target.value as TransactionType | "ALL",
                }))
              }
            >
              <option value="ALL">All types</option>
              {TRANSACTION_TYPES.map((txType) => (
                <option key={txType} value={txType}>
                  {txType}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <label
              htmlFor="ledger-filter-search"
              className="mb-1 block text-xs font-bold tracking-[0.04em] text-text-muted uppercase"
            >
              Instrument / Notes
            </label>
            <Input
              id="ledger-filter-search"
              type="search"
              value={filters.q}
              onChange={(e) =>
                setFilters((prev) => ({ ...prev, q: e.target.value }))
              }
              placeholder="Ticker, ISIN, or notes..."
            />
          </div>

          <div>
            <label
              htmlFor="ledger-filter-from"
              className="mb-1 block text-xs font-bold tracking-[0.04em] text-text-muted uppercase"
            >
              From Date
            </label>
            <Input
              id="ledger-filter-from"
              type="date"
              tabular
              value={filters.from}
              onChange={(e) =>
                setFilters((prev) => ({ ...prev, from: e.target.value }))
              }
            />
          </div>

          <div>
            <label
              htmlFor="ledger-filter-to"
              className="mb-1 block text-xs font-bold tracking-[0.04em] text-text-muted uppercase"
            >
              To Date
            </label>
            <Input
              id="ledger-filter-to"
              type="date"
              tabular
              value={filters.to}
              onChange={(e) =>
                setFilters((prev) => ({ ...prev, to: e.target.value }))
              }
            />
          </div>
        </div>

        {hasActiveFilters ? (
          <div className="mt-3 flex items-center justify-between border-t border-border-subtle pt-2.5">
            <p className="m-0 text-xs text-text-muted">
              Showing filtered ledger entries ({transactions.length})
            </p>
            <Button variant="ghost" size="sm" onClick={handleResetFilters}>
              Clear filters
            </Button>
          </div>
        ) : null}
      </section>

      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-danger bg-danger-bg p-4 text-sm text-danger"
        >
          <div>
            <p className="m-0 font-bold">
              {error.status > 0 ? `${error.status} ` : ""}
              {error.title} — <span className="ui-tabular">{error.code}</span>
            </p>
            <p className="mt-1 mb-0">{error.detail}</p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void fetchTransactions(filters, { append: false })}
          >
            Retry
          </Button>
        </div>
      ) : null}

      {isLoading ? (
        <LedgerTableSkeleton />
      ) : !error && transactions.length === 0 ? (
        <EmptyState
          title={
            hasActiveFilters
              ? "No Matching Transactions"
              : "No Transactions Recorded Yet"
          }
          description={
            hasActiveFilters
              ? "No ledger entries match your current account, type, date range, or search filters."
              : "Add your first BUY lot manually or import a broker file to begin tracking weighted-average cost basis."
          }
          action={
            hasActiveFilters ? (
              <Button variant="secondary" onClick={handleResetFilters}>
                Clear Filters
              </Button>
            ) : (
              <Button variant="primary" onClick={openCreateDrawer}>
                + Record First Transaction
              </Button>
            )
          }
        />
      ) : !error ? (
        <>
          <LedgerTable
            transactions={transactions}
            baseCurrency={baseCurrency}
            onEdit={openEditDrawer}
            onDelete={(tx) => setDeletingTx(tx)}
          />

          <div className="flex flex-wrap items-center justify-between gap-3 px-1">
            <p className="ui-tabular m-0 text-xs text-text-muted">
              Showing {transactions.length}{" "}
              {transactions.length === 1 ? "transaction" : "transactions"}
              {hasMore ? " (more available)" : ""}
            </p>
            {hasMore && nextCursor ? (
              <Button
                variant="secondary"
                onClick={handleLoadMore}
                isLoading={isLoadingMore}
              >
                Load more
              </Button>
            ) : null}
          </div>
        </>
      ) : null}

      <TransactionDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        mode={drawerMode}
        initialTransaction={editingTx}
        accounts={accounts}
        instruments={instruments}
        baseCurrency={baseCurrency}
        onSaved={handleSaved}
      />

      <DeleteTransactionModal
        transaction={deletingTx}
        baseCurrency={baseCurrency}
        onClose={() => setDeletingTx(null)}
        onDeleted={handleDeleted}
      />
    </div>
  );
}
