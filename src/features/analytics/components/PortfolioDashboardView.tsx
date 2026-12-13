"use client";

import Link from "next/link";
import React, { useCallback, useRef, useState } from "react";
import {
  Badge,
  Button,
  Card,
  CardTitle,
  DeltaIndicator,
  EmptyState,
  Modal,
  MonetaryValue,
  Select,
  SkeletonCard,
} from "@/components/ui";
import { AllocationDonutChart } from "@/features/analytics/components/AllocationDonutChart";
import { PriceVsFxCard } from "@/features/analytics/components/PriceVsFxCard";
import type {
  AllocationDimension,
  AnalyticsSummaryDto,
} from "@/features/analytics/contracts";
import {
  ALLOCATION_DIMENSION_LABELS,
  ASSET_CLASS_LABELS,
  formatMoneyAmount,
  formatPercent,
  formatStaleTimestamp,
  getDeltaDirection,
  MIC_LABELS,
} from "@/features/analytics/format";
import type { AccountDto } from "@/features/ledger/contracts";
import type { TagDto } from "@/features/taxonomy/contracts";
import type { AssetClass, MarketMic } from "@/lib/contracts/common";

const ASSET_CLASSES: readonly AssetClass[] = [
  "ETF",
  "STOCK",
  "CRYPTO",
  "BOND",
  "COMMODITY",
  "CASH",
];

const MARKET_MICS: readonly MarketMic[] = [
  "XWAR",
  "XETR",
  "XLON",
  "XNYS",
  "XNAS",
  "CRYPTO",
];

interface DashboardFilterState {
  accountId: string;
  assetClass: string;
  mic: string;
  exposureRegion: string;
  currency: string;
  tagId: string;
}

const DEFAULT_FILTERS: DashboardFilterState = {
  accountId: "all",
  assetClass: "",
  mic: "",
  exposureRegion: "",
  currency: "",
  tagId: "",
};

export interface PortfolioDashboardViewProps {
  initialSummary: AnalyticsSummaryDto;
  accounts: AccountDto[];
  tags: TagDto[];
  initialError?: string | null;
}

export function PortfolioDashboardView({
  initialSummary,
  accounts,
  tags,
  initialError = null,
}: PortfolioDashboardViewProps) {
  const [summary, setSummary] = useState<AnalyticsSummaryDto>(initialSummary);
  const [filters, setFilters] = useState<DashboardFilterState>({
    accountId: initialSummary.filters.accountId ?? "all",
    assetClass: initialSummary.filters.assetClass ?? "",
    mic: initialSummary.filters.mic ?? "",
    exposureRegion: initialSummary.filters.exposureRegion ?? "",
    currency: initialSummary.filters.currency ?? "",
    tagId: initialSummary.filters.tagId ?? "",
  });
  const [dimension, setDimension] = useState<AllocationDimension>("assetClass");
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(initialError);
  const [filterModalOpen, setFilterModalOpen] = useState(false);

  // Preserve exposure/currency options from initial full portfolio so dropdowns don't collapse
  const allExposureRegions = Array.from(
    new Set([
      ...initialSummary.availableFilters.exposureRegions,
      ...summary.availableFilters.exposureRegions,
    ])
  ).sort((a, b) => a.localeCompare(b));

  const allCurrencies = Array.from(
    new Set([
      ...initialSummary.availableFilters.currencies,
      ...summary.availableFilters.currencies,
    ])
  ).sort((a, b) => a.localeCompare(b));

  const requestSeqRef = useRef(0);

  const fetchSummary = useCallback(async (nextFilters: DashboardFilterState) => {
    const seq = ++requestSeqRef.current;
    setIsLoading(true);
    setErrorMsg(null);

    const params = new URLSearchParams();
    if (nextFilters.accountId && nextFilters.accountId !== "all") {
      params.set("accountId", nextFilters.accountId);
    }
    if (nextFilters.assetClass) params.set("assetClass", nextFilters.assetClass);
    if (nextFilters.mic) params.set("mic", nextFilters.mic);
    if (nextFilters.exposureRegion) {
      params.set("exposureRegion", nextFilters.exposureRegion);
    }
    if (nextFilters.currency) params.set("currency", nextFilters.currency);
    if (nextFilters.tagId) params.set("tagId", nextFilters.tagId);

    const qs = params.toString();
    const url = qs ? `/api/analytics/summary?${qs}` : "/api/analytics/summary";

    try {
      const res = await fetch(url, { cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (seq !== requestSeqRef.current) return;

      if (!res.ok || !json?.ok) {
        setErrorMsg(
          json?.detail ?? "Could not load portfolio analytics summary."
        );
        return;
      }

      setSummary(json.data as AnalyticsSummaryDto);
    } catch {
      if (seq !== requestSeqRef.current) return;
      setErrorMsg("Network error while loading portfolio analytics.");
    } finally {
      if (seq === requestSeqRef.current) {
        setIsLoading(false);
      }
    }
  }, []);

  function updateFilter<K extends keyof DashboardFilterState>(
    key: K,
    value: DashboardFilterState[K]
  ) {
    const next = { ...filters, [key]: value };
    setFilters(next);
    void fetchSummary(next);
  }

  function resetAllFilters() {
    setFilters(DEFAULT_FILTERS);
    void fetchSummary(DEFAULT_FILTERS);
  }

  const activeFilterCount = [
    filters.accountId !== "all",
    Boolean(filters.assetClass),
    Boolean(filters.mic),
    Boolean(filters.exposureRegion),
    Boolean(filters.currency),
    Boolean(filters.tagId),
  ].filter(Boolean).length;

  const selectedAccount = accounts.find((a) => a.id === filters.accountId);
  const scopeLabel = selectedAccount
    ? `${selectedAccount.name} Account`
    : `All Accounts (${accounts.length})`;

  const isEmptyPortfolio =
    summary.kpis.openPositionsCount === 0 &&
    summary.kpis.closedPositionsCount === 0;

  const unrealizedDir = getDeltaDirection(summary.kpis.totalUnrealizedPnlBase);
  const realizedDir = getDeltaDirection(summary.kpis.totalRealizedPnlBase);

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="m-0 text-xs font-bold tracking-wider uppercase text-text-muted">
            {scopeLabel} · Base Currency {summary.baseCurrency}
          </p>
          <h1 className="m-0 font-display text-2xl font-bold tracking-tight text-text">
            Portfolio Overview
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={() => setFilterModalOpen(true)}
          >
            {activeFilterCount > 0
              ? `Filters (${activeFilterCount})`
              : "Filters (All)"}
          </Button>
          <Link
            href="/ledger"
            className="inline-flex min-h-11 items-center justify-center rounded-sm border border-primary bg-primary px-3.5 py-2 text-sm font-semibold text-primary-fg transition-colors hover:bg-primary-hover"
          >
            + Record Transaction
          </Link>
        </div>
      </header>

      {/* Account Switcher Strip */}
      <div
        role="group"
        aria-label="Logical account switcher"
        className="flex flex-wrap gap-1.5"
      >
        <button
          type="button"
          aria-pressed={filters.accountId === "all"}
          onClick={() => updateFilter("accountId", "all")}
          className={`min-h-11 rounded-sm border px-3 py-1.5 text-sm font-semibold transition-colors cursor-pointer ${
            filters.accountId === "all"
              ? "border-primary bg-primary-tint text-primary"
              : "border-border bg-surface text-text hover:bg-surface-muted"
          }`}
        >
          All Accounts ({accounts.length})
        </button>
        {accounts.map((acc) => {
          const active = filters.accountId === acc.id;
          return (
            <button
              key={acc.id}
              type="button"
              aria-pressed={active}
              onClick={() => updateFilter("accountId", acc.id)}
              className={`min-h-11 rounded-sm border px-3 py-1.5 text-sm font-semibold transition-colors cursor-pointer ${
                active
                  ? "border-primary bg-primary-tint text-primary"
                  : "border-border bg-surface text-text hover:bg-surface-muted"
              }`}
            >
              {acc.name}
            </button>
          );
        })}
      </div>

      {/* Multi-Dimensional Filter Bar */}
      <section
        aria-label="Multi-dimensional portfolio filters"
        className="grid grid-cols-1 gap-2 rounded-md border border-border-subtle bg-surface p-3 sm:grid-cols-2 lg:grid-cols-5"
      >
        <Select
          aria-label="Asset class filter"
          value={filters.assetClass}
          onChange={(e) => updateFilter("assetClass", e.target.value)}
        >
          <option value="">Asset Class: All</option>
          {ASSET_CLASSES.map((cls) => (
            <option key={cls} value={cls}>
              {ASSET_CLASS_LABELS[cls]}
            </option>
          ))}
        </Select>

        <Select
          aria-label="Market MIC filter"
          value={filters.mic}
          onChange={(e) => updateFilter("mic", e.target.value)}
        >
          <option value="">Market: All MICs</option>
          {MARKET_MICS.map((mic) => (
            <option key={mic} value={mic}>
              {MIC_LABELS[mic]}
            </option>
          ))}
        </Select>

        <Select
          aria-label="Exposure region filter"
          value={filters.exposureRegion}
          onChange={(e) => updateFilter("exposureRegion", e.target.value)}
        >
          <option value="">Exposure: All Regions</option>
          {allExposureRegions.map((region) => (
            <option key={region} value={region}>
              {region}
            </option>
          ))}
        </Select>

        <Select
          aria-label="Instrument currency filter"
          value={filters.currency}
          onChange={(e) => updateFilter("currency", e.target.value)}
        >
          <option value="">Currency: All</option>
          {allCurrencies.map((curr) => (
            <option key={curr} value={curr}>
              {curr}
            </option>
          ))}
        </Select>

        <Select
          aria-label="Custom tag filter"
          value={filters.tagId}
          onChange={(e) => updateFilter("tagId", e.target.value)}
        >
          <option value="">Tag: All Tags</option>
          {tags.map((tag) => (
            <option key={tag.id} value={tag.id}>
              #{tag.name}
            </option>
          ))}
        </Select>
      </section>

      {/* Error State */}
      {errorMsg ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-danger bg-danger-bg p-4 text-sm text-danger"
        >
          <div>
            <strong className="block font-bold">
              Analytics Valuation Unavailable
            </strong>
            <span>{errorMsg}</span>
          </div>
          <Button
            type="button"
            variant="secondary"
            onClick={() => void fetchSummary(filters)}
          >
            Retry Valuation
          </Button>
        </div>
      ) : null}

      {/* Loading State (Matched-Shape Skeletons) */}
      {isLoading ? (
        <div aria-busy="true" aria-live="polite" className="space-y-3.5">
          <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-[1.55fr_1fr_1fr]">
            <SkeletonCard className="h-32" />
            <SkeletonCard className="h-32" />
            <SkeletonCard className="h-32" />
          </div>
          <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-[1.15fr_1fr]">
            <SkeletonCard className="h-64" />
            <SkeletonCard className="h-64" />
          </div>
        </div>
      ) : null}

      {/* Empty State */}
      {!isLoading && !errorMsg && isEmptyPortfolio ? (
        activeFilterCount > 0 ? (
          <EmptyState
            title="No Positions Match Active Filters"
            description="Adjust or reset your account, asset class, market, exposure, currency, or tag filters to see portfolio valuations."
            action={
              <Button
                type="button"
                variant="primary"
                onClick={resetAllFilters}
              >
                Reset All Filters
              </Button>
            }
          />
        ) : (
          <EmptyState
            title="Your Portfolio Ledger Is Ready"
            description="Record your first BUY lot or import an XTB / mBank / Universal CSV file to compute live PLN valuations and Price vs. FX returns."
            action={
              <>
                <Link
                  href="/ledger"
                  className="inline-flex min-h-11 items-center justify-center rounded-sm border border-primary bg-primary px-4 py-2 text-sm font-semibold text-primary-fg transition-colors hover:bg-primary-hover"
                >
                  + Add First Transaction
                </Link>
                <Link
                  href="/import-export"
                  className="inline-flex min-h-11 items-center justify-center rounded-sm border border-border bg-surface px-4 py-2 text-sm font-semibold text-text transition-colors hover:bg-surface-muted"
                >
                  Import Broker CSV / XLSX
                </Link>
              </>
            }
          />
        )
      ) : null}

      {/* Populated State */}
      {!isLoading && !errorMsg && !isEmptyPortfolio ? (
        <div className="space-y-3.5">
          {/* Stale Quote Warning Banner (AC-13) */}
          {summary.stale.hasStaleData ? (
            <div
              role="status"
              data-testid="stale-data-banner"
              className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-warning bg-warning-bg px-3.5 py-2.5 text-xs font-semibold text-warning"
            >
              <span>
                Stale Quote Notice ({summary.stale.staleCount}{" "}
                {summary.stale.staleCount === 1 ? "instrument" : "instruments"}
                ):{" "}
                {summary.stale.items
                  .slice(0, 3)
                  .map((i) => i.ticker)
                  .join(", ")}
                {summary.stale.items.length > 3
                  ? ` +${summary.stale.items.length - 3} more`
                  : ""}{" "}
                showing last verified cached close.
              </span>
              <span className="ui-tabular">
                Oldest stale: {formatStaleTimestamp(summary.stale.oldestQuoteAt)}
              </span>
            </div>
          ) : null}

          {/* Hero KPI Strip */}
          <section
            aria-label="Portfolio headline metrics"
            className="grid grid-cols-1 gap-3.5 lg:grid-cols-[1.55fr_1fr_1fr]"
          >
            <Card className="p-4">
              <p className="m-0 text-xs font-bold tracking-wider uppercase text-text-muted">
                Net Portfolio Value ({summary.baseCurrency})
              </p>
              <p className="my-1.5 text-3xl leading-tight font-bold tracking-tight text-text">
                <MonetaryValue
                  amount={formatMoneyAmount(summary.kpis.totalMarketValueBase)}
                  currency={summary.baseCurrency}
                />
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <DeltaIndicator
                  direction={unrealizedDir}
                  value={formatPercent(summary.kpis.totalUnrealizedPnlPct, {
                    signed: true,
                  })}
                  asBadge
                />
                <span className="text-xs text-text-muted">
                  <MonetaryValue
                    amount={formatMoneyAmount(
                      summary.kpis.totalUnrealizedPnlBase,
                      { signed: true }
                    )}
                    currency={summary.baseCurrency}
                    signed
                    suffix="unrealized"
                  />
                </span>
              </div>
            </Card>

            <Card className="p-4">
              <p className="m-0 text-xs font-bold tracking-wider uppercase text-text-muted">
                Invested Cost Basis
              </p>
              <p className="my-2 text-2xl font-bold tracking-tight text-text">
                <MonetaryValue
                  amount={formatMoneyAmount(summary.kpis.totalCostBasisBase)}
                  currency={summary.baseCurrency}
                />
              </p>
              <p className="m-0 text-xs text-text-muted">
                {summary.kpis.openPositionsCount} open{" "}
                {summary.kpis.openPositionsCount === 1
                  ? "position"
                  : "positions"}
                {summary.kpis.closedPositionsCount > 0
                  ? ` · ${summary.kpis.closedPositionsCount} closed`
                  : ""}
              </p>
            </Card>

            <Card className="p-4">
              <p className="m-0 text-xs font-bold tracking-wider uppercase text-text-muted">
                Realized P&amp;L + Net Div
              </p>
              <p
                className={`my-2 text-2xl font-bold tracking-tight ${
                  realizedDir === "up"
                    ? "text-success"
                    : realizedDir === "down"
                      ? "text-danger"
                      : "text-text"
                }`}
              >
                <MonetaryValue
                  amount={formatMoneyAmount(summary.kpis.totalRealizedPnlBase, {
                    signed: true,
                  })}
                  currency={summary.baseCurrency}
                  signed
                />
              </p>
              <div className="flex flex-wrap items-center gap-2 text-xs text-text-muted">
                <DeltaIndicator
                  direction={realizedDir}
                  value={formatPercent(summary.kpis.totalRealizedPnlPct, {
                    signed: true,
                  })}
                />
                <span>
                  Net div:{" "}
                  <MonetaryValue
                    amount={formatMoneyAmount(
                      summary.kpis.totalNetDividendsBase
                    )}
                    currency={summary.baseCurrency}
                  />
                </span>
              </div>
            </Card>
          </section>

          {/* Price vs. FX Decomposition & 100%-Normalized Allocation Donut */}
          <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-[1.15fr_1fr]">
            <PriceVsFxCard
              kpis={summary.kpis}
              baseCurrency={summary.baseCurrency}
            />
            <AllocationDonutChart
              allocations={summary.allocations}
              dimension={dimension}
              onDimensionChange={setDimension}
              baseCurrency={summary.baseCurrency}
            />
          </div>

          {/* Top Holdings Preview */}
          {summary.topHoldings.length > 0 ? (
            <Card className="overflow-hidden p-0">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle px-4 py-3">
                <CardTitle>Top Open Holdings</CardTitle>
                <Link
                  href="/holdings"
                  className="text-xs font-semibold text-primary hover:underline"
                >
                  View all holdings →
                </Link>
              </div>
              <div className="w-full overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-border bg-surface-muted text-[11px] font-bold tracking-wider uppercase text-text-muted">
                      <th scope="col" className="px-4 py-2.5">
                        Instrument
                      </th>
                      <th scope="col" className="px-4 py-2.5 text-right">
                        Value ({summary.baseCurrency})
                      </th>
                      <th scope="col" className="px-4 py-2.5 text-right">
                        Weight
                      </th>
                      <th scope="col" className="px-4 py-2.5 text-right">
                        Price %
                      </th>
                      <th scope="col" className="px-4 py-2.5 text-right">
                        FX %
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.topHoldings.map((h) => (
                      <tr
                        key={h.instrumentId}
                        className="border-b border-border-subtle last:border-b-0"
                      >
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-2">
                            <span className="ui-tabular font-bold text-text">
                              {h.ticker}
                            </span>
                            {h.isStale ? (
                              <Badge variant="warn">Stale</Badge>
                            ) : null}
                          </div>
                          <span className="block text-[11px] text-text-muted">
                            {h.displayName} · {h.mic}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right font-semibold text-text">
                          <MonetaryValue
                            amount={formatMoneyAmount(h.marketValueBase)}
                            currency={summary.baseCurrency}
                          />
                        </td>
                        <td className="ui-tabular px-4 py-2.5 text-right text-text">
                          {h.weightPct}%
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <DeltaIndicator
                            direction={getDeltaDirection(
                              h.unrealizedPriceReturnPct
                            )}
                            value={formatPercent(h.unrealizedPriceReturnPct, {
                              signed: true,
                            })}
                          />
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <DeltaIndicator
                            direction={getDeltaDirection(
                              h.unrealizedFxImpactPct
                            )}
                            value={formatPercent(h.unrealizedFxImpactPct, {
                              signed: true,
                            })}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          ) : null}
        </div>
      ) : null}

      {/* Filter & Allocation Dimension Modal */}
      <Modal
        open={filterModalOpen}
        onClose={() => setFilterModalOpen(false)}
        title="Allocation Dimension & Filters"
      >
        <p className="mb-3 text-sm text-text-muted">
          Select how allocation charts re-normalize to 100% of your active
          filter subset.
        </p>
        <div className="mb-4 space-y-3">
          <label className="block text-xs font-semibold text-text">
            Chart Breakdown Dimension
            <Select
              aria-label="Chart breakdown dimension"
              className="mt-1"
              value={dimension}
              onChange={(e) =>
                setDimension(e.target.value as AllocationDimension)
              }
            >
              {(
                Object.keys(
                  ALLOCATION_DIMENSION_LABELS
                ) as AllocationDimension[]
              ).map((dim) => (
                <option key={dim} value={dim}>
                  Breakdown: {ALLOCATION_DIMENSION_LABELS[dim]}
                </option>
              ))}
            </Select>
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="primary"
            onClick={() => setFilterModalOpen(false)}
          >
            Apply Breakdown
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              resetAllFilters();
              setFilterModalOpen(false);
            }}
          >
            Reset All
          </Button>
        </div>
      </Modal>
    </div>
  );
}
