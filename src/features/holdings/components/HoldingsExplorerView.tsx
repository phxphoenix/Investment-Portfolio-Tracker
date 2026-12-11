"use client";

import Link from "next/link";
import React, { useCallback, useMemo, useRef, useState } from "react";
import {
  Badge,
  Button,
  DeltaIndicator,
  EmptyState,
  MonetaryValue,
  Select,
  SkeletonCard,
} from "@/components/ui";
import {
  ASSET_CLASS_LABELS,
  formatMoneyAmount,
  formatPercent,
  formatQuantityDisplay,
  getDeltaDirection,
  MIC_LABELS,
} from "@/features/analytics/format";
import type {
  AccountDto,
  HoldingDto,
  HoldingsSummaryResponseDto,
} from "@/features/ledger/contracts";
import { InstrumentDrawer, TagChip } from "@/features/taxonomy/components";
import type {
  EffectiveInstrumentDto,
  TagDto,
} from "@/features/taxonomy/contracts";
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

type PositionStatusFilter = "open" | "closed" | "all";
type SortColumn =
  | "ticker"
  | "quantity"
  | "marketValueBase"
  | "weightPct"
  | "unrealizedPriceReturnPct"
  | "unrealizedFxImpactPct"
  | "realizedPnlBase";
type SortDirection = "asc" | "desc";

interface HoldingsFilterState {
  accountId: string;
  status: PositionStatusFilter;
  assetClass: string;
  mic: string;
  exposureRegion: string;
  currency: string;
  tagId: string;
}

const DEFAULT_FILTERS: HoldingsFilterState = {
  accountId: "all",
  status: "open",
  assetClass: "",
  mic: "",
  exposureRegion: "",
  currency: "",
  tagId: "",
};

function holdingToEffectiveInstrument(
  h: HoldingDto
): EffectiveInstrumentDto {
  const hasOverride =
    h.displayName !== h.name ||
    h.effectiveAssetClass !== h.assetClass ||
    h.effectiveExposureRegion !== h.exposureRegion;

  return {
    id: h.instrumentId,
    ticker: h.ticker,
    isin: h.isin,
    mic: h.mic,
    listingCountry: h.listingCountry,
    currency: h.currency,
    verified: true,
    isActive: true,
    displayName: h.displayName,
    assetClass: h.effectiveAssetClass,
    exposureRegion: h.effectiveExposureRegion,
    hasOverride,
    globalDefaults: {
      name: h.name,
      assetClass: h.assetClass,
      exposureRegion: h.exposureRegion,
      listingCountry: h.listingCountry,
      mic: h.mic,
      currency: h.currency,
    },
    override: hasOverride
      ? {
          aliasName: h.displayName !== h.name ? h.displayName : null,
          overrideAssetClass:
            h.effectiveAssetClass !== h.assetClass
              ? h.effectiveAssetClass
              : null,
          overrideExposureRegion:
            h.effectiveExposureRegion !== h.exposureRegion
              ? h.effectiveExposureRegion
              : null,
          notes: null,
          updatedAt: new Date().toISOString(),
        }
      : null,
    tags: h.tags,
  };
}

export interface HoldingsExplorerViewProps {
  initialHoldings: HoldingsSummaryResponseDto;
  accounts: AccountDto[];
  tags: TagDto[];
  initialError?: string | null;
}

export function HoldingsExplorerView({
  initialHoldings,
  accounts,
  tags,
  initialError = null,
}: HoldingsExplorerViewProps) {
  const [summary, setSummary] =
    useState<HoldingsSummaryResponseDto>(initialHoldings);
  const [filters, setFilters] = useState<HoldingsFilterState>({
    ...DEFAULT_FILTERS,
    accountId: initialHoldings.accountId ?? "all",
    status: initialHoldings.status ?? "open",
  });
  const [sortCol, setSortCol] = useState<SortColumn>("marketValueBase");
  const [sortDir, setSortDir] = useState<SortDirection>("desc");
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(initialError);

  // InstrumentDrawer state
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerInstrument, setDrawerInstrument] =
    useState<EffectiveInstrumentDto | null>(null);

  const requestSeqRef = useRef(0);

  // Collect stable filter dropdown options from initial & current holdings
  const exposureRegions = useMemo(() => {
    const set = new Set<string>();
    for (const h of initialHoldings.items) set.add(h.effectiveExposureRegion);
    for (const h of summary.items) set.add(h.effectiveExposureRegion);
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [initialHoldings.items, summary.items]);

  const currencies = useMemo(() => {
    const set = new Set<string>();
    for (const h of initialHoldings.items) set.add(h.currency);
    for (const h of summary.items) set.add(h.currency);
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [initialHoldings.items, summary.items]);

  const fetchHoldings = useCallback(async (next: HoldingsFilterState) => {
    const seq = ++requestSeqRef.current;
    setIsLoading(true);
    setErrorMsg(null);

    const params = new URLSearchParams();
    if (next.accountId && next.accountId !== "all") {
      params.set("accountId", next.accountId);
    }
    params.set("status", next.status);
    if (next.assetClass) params.set("assetClass", next.assetClass);
    if (next.mic) params.set("mic", next.mic);
    if (next.exposureRegion) params.set("exposureRegion", next.exposureRegion);
    if (next.currency) params.set("currency", next.currency);
    if (next.tagId) params.set("tagId", next.tagId);

    try {
      const res = await fetch(`/api/holdings?${params.toString()}`, {
        cache: "no-store",
      });
      const json = await res.json().catch(() => null);
      if (seq !== requestSeqRef.current) return;

      if (!res.ok || !json?.ok) {
        setErrorMsg(json?.detail ?? "Failed to recompute portfolio holdings.");
        return;
      }

      setSummary(json.data as HoldingsSummaryResponseDto);
    } catch {
      if (seq !== requestSeqRef.current) return;
      setErrorMsg("Network error while loading portfolio holdings.");
    } finally {
      if (seq === requestSeqRef.current) {
        setIsLoading(false);
      }
    }
  }, []);

  function updateFilter<K extends keyof HoldingsFilterState>(
    key: K,
    value: HoldingsFilterState[K]
  ) {
    const next = { ...filters, [key]: value };
    setFilters(next);
    void fetchHoldings(next);
  }

  function resetFilters() {
    setFilters(DEFAULT_FILTERS);
    void fetchHoldings(DEFAULT_FILTERS);
  }

  function handleSort(column: SortColumn) {
    if (sortCol === column) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortCol(column);
      setSortDir(column === "ticker" ? "asc" : "desc");
    }
  }

  const sortedItems = useMemo(() => {
    const list = [...summary.items];
    const dir = sortDir === "asc" ? 1 : -1;

    list.sort((a, b) => {
      if (sortCol === "ticker") {
        return a.ticker.localeCompare(b.ticker) * dir;
      }
      const valA = Number(a[sortCol] ?? 0);
      const valB = Number(b[sortCol] ?? 0);
      if (valA !== valB) return (valA - valB) * dir;
      return a.ticker.localeCompare(b.ticker);
    });

    return list;
  }, [summary.items, sortCol, sortDir]);

  async function handleInspectInstrument(holding: HoldingDto) {
    // Open drawer immediately with holding-derived DTO, then hydrate full notes/details from taxonomy API
    const fallback = holdingToEffectiveInstrument(holding);
    setDrawerInstrument(fallback);
    setDrawerOpen(true);

    try {
      const res = await fetch(`/api/instruments/${holding.instrumentId}`, {
        cache: "no-store",
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.ok && json.data) {
        setDrawerInstrument(json.data as EffectiveInstrumentDto);
      }
    } catch {
      // Keep fallback DTO if network fetch fails
    }
  }

  const hasActiveFilters =
    filters.accountId !== "all" ||
    Boolean(filters.assetClass) ||
    Boolean(filters.mic) ||
    Boolean(filters.exposureRegion) ||
    Boolean(filters.currency) ||
    Boolean(filters.tagId);

  function renderSortButton(column: SortColumn, label: string, alignRight = true) {
    const active = sortCol === column;
    const indicator = active ? (sortDir === "asc" ? " ▲" : " ▼") : "";
    return (
      <button
        type="button"
        onClick={() => handleSort(column)}
        className={`inline-flex items-center gap-1 font-bold tracking-wider uppercase cursor-pointer hover:text-text ${
          alignRight ? "justify-end" : "justify-start"
        } ${active ? "text-primary" : "text-text-muted"}`}
      >
        <span>{label}</span>
        {indicator ? <span aria-hidden="true">{indicator}</span> : null}
      </button>
    );
  }

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="m-0 text-xs font-bold tracking-wider uppercase text-text-muted">
            Dynamic Weighted-Average Positions · Open &amp; Closed
          </p>
          <h1 className="m-0 font-display text-2xl font-bold tracking-tight text-text">
            Holdings Explorer
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/ledger"
            className="inline-flex min-h-11 items-center justify-center rounded-sm border border-primary bg-primary px-3.5 py-2 text-sm font-semibold text-primary-fg transition-colors hover:bg-primary-hover"
          >
            + Add Lot
          </Link>
        </div>
      </header>

      {/* Account Switcher & Open/Closed Status Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2">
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

        {/* Open / Closed / All Toggle (AC-06) */}
        <div
          role="group"
          aria-label="Position status filter"
          className="flex flex-wrap gap-1.5"
        >
          {(
            [
              { value: "open", label: "Open Positions" },
              { value: "closed", label: "Closed Positions" },
              { value: "all", label: "All Positions" },
            ] as const
          ).map((opt) => {
            const active = filters.status === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                aria-pressed={active}
                onClick={() => updateFilter("status", opt.value)}
                className={`min-h-11 rounded-sm border px-3 py-1.5 text-sm font-semibold transition-colors cursor-pointer ${
                  active
                    ? "border-primary bg-primary-tint text-primary"
                    : "border-border bg-surface text-text hover:bg-surface-muted"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Multi-Dimensional Filter Bar */}
      <section
        aria-label="Holdings multi-dimensional filters"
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
          {exposureRegions.map((region) => (
            <option key={region} value={region}>
              {region}
            </option>
          ))}
        </Select>

        <Select
          aria-label="Currency filter"
          value={filters.currency}
          onChange={(e) => updateFilter("currency", e.target.value)}
        >
          <option value="">Currency: All</option>
          {currencies.map((curr) => (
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

      {/* Stale Data Banner (AC-13) */}
      {!isLoading && !errorMsg && summary.hasStaleData ? (
        <div
          role="status"
          data-testid="holdings-stale-banner"
          className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-warning bg-warning-bg px-3.5 py-2 text-xs font-semibold text-warning"
        >
          <span>
            Stale Quote Notice: {summary.staleCount} open{" "}
            {summary.staleCount === 1 ? "position" : "positions"} using cached
            quotes or FX rates past freshness threshold.
          </span>
        </div>
      ) : null}

      {/* Error State */}
      {errorMsg ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-danger bg-danger-bg p-4 text-sm text-danger"
        >
          <div>
            <strong className="block font-bold">
              Failed to Recompute Holdings
            </strong>
            <span>{errorMsg}</span>
          </div>
          <Button
            type="button"
            variant="secondary"
            onClick={() => void fetchHoldings(filters)}
          >
            Retry
          </Button>
        </div>
      ) : null}

      {/* Loading State */}
      {isLoading ? (
        <div aria-busy="true" aria-live="polite" className="space-y-2">
          <SkeletonCard className="h-14" />
          <SkeletonCard className="h-14" />
          <SkeletonCard className="h-14" />
          <SkeletonCard className="h-14" />
        </div>
      ) : null}

      {/* Empty State */}
      {!isLoading && !errorMsg && sortedItems.length === 0 ? (
        <EmptyState
          title={
            filters.status === "closed"
              ? "No Closed Positions Found"
              : "No Holdings Match This Filter"
          }
          description={
            hasActiveFilters
              ? "Reset your active filters or switch to All Accounts to inspect your holdings."
              : filters.status === "closed"
                ? "Positions that have been fully sold (quantity = 0) will appear here with their realized P&L."
                : "Record your first BUY transaction or import a broker CSV to populate open positions."
          }
          action={
            hasActiveFilters ? (
              <Button type="button" variant="primary" onClick={resetFilters}>
                Reset Filters
              </Button>
            ) : (
              <Link
                href="/ledger"
                className="inline-flex min-h-11 items-center justify-center rounded-sm border border-primary bg-primary px-4 py-2 text-sm font-semibold text-primary-fg transition-colors hover:bg-primary-hover"
              >
                + Record Transaction
              </Link>
            )
          }
        />
      ) : null}

      {/* Populated Holdings Table */}
      {!isLoading && !errorMsg && sortedItems.length > 0 ? (
        <section
          aria-label="Portfolio holdings table"
          className="overflow-hidden rounded-md border border-border bg-surface"
        >
          <div className="w-full overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-surface-muted text-[11px]">
                  <th scope="col" className="px-3 py-2.5">
                    {renderSortButton("ticker", "Instrument / ISIN / MIC", false)}
                  </th>
                  <th
                    scope="col"
                    className="px-3 py-2.5 font-bold tracking-wider uppercase text-text-muted"
                  >
                    Account &amp; Tags
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    {renderSortButton("quantity", "Quantity")}
                  </th>
                  <th
                    scope="col"
                    className="px-3 py-2.5 text-right font-bold tracking-wider uppercase text-text-muted"
                  >
                    Avg Cost
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    {renderSortButton(
                      "marketValueBase",
                      `Value (${summary.baseCurrency})`
                    )}
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    {renderSortButton("weightPct", "Weight")}
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    {renderSortButton("unrealizedPriceReturnPct", "Price %")}
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    {renderSortButton("unrealizedFxImpactPct", "FX %")}
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right">
                    {renderSortButton(
                      "realizedPnlBase",
                      `Realized (${summary.baseCurrency})`
                    )}
                  </th>
                  <th
                    scope="col"
                    className="px-3 py-2.5 font-bold tracking-wider uppercase text-text-muted"
                  >
                    Taxonomy
                  </th>
                </tr>
              </thead>
              <tbody>
                {sortedItems.map((h) => {
                  const realizedDir = getDeltaDirection(h.realizedPnlBase);
                  return (
                    <tr
                      key={h.instrumentId}
                      className="border-b border-border-subtle last:border-b-0 hover:bg-surface-muted/50"
                    >
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="ui-tabular font-bold text-text">
                            {h.ticker}
                          </span>
                          {h.status === "CLOSED" ? (
                            <Badge variant="neutral">Closed</Badge>
                          ) : null}
                          {h.isStale ? (
                            <Badge variant="warn">Stale</Badge>
                          ) : null}
                        </div>
                        <span className="block text-[11px] text-text-muted">
                          {h.displayName}
                          {h.isin ? ` · ${h.isin}` : ""} · {h.mic} ·{" "}
                          {h.effectiveExposureRegion}
                        </span>
                      </td>

                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap items-center gap-1">
                          {h.accounts.map((acc) => (
                            <span
                              key={acc.accountId}
                              className="inline-flex rounded-sm border border-border-subtle bg-surface-muted px-1.5 py-0.5 text-[11px] font-semibold text-text"
                            >
                              {acc.accountName}
                            </span>
                          ))}
                          {h.tags.map((tag) => (
                            <TagChip
                              key={tag.id}
                              name={tag.name}
                              colorToken={tag.colorToken}
                            />
                          ))}
                        </div>
                      </td>

                      <td className="ui-tabular px-3 py-2.5 text-right whitespace-nowrap text-text">
                        {formatQuantityDisplay(h.quantity)}
                      </td>

                      <td className="px-3 py-2.5 text-right whitespace-nowrap text-text">
                        {h.status === "OPEN" ? (
                          <MonetaryValue
                            amount={formatMoneyAmount(h.avgCostNative)}
                            currency={h.currency}
                          />
                        ) : (
                          <span className="text-text-muted">—</span>
                        )}
                      </td>

                      <td className="px-3 py-2.5 text-right whitespace-nowrap font-semibold text-text">
                        <MonetaryValue
                          amount={formatMoneyAmount(h.marketValueBase)}
                          currency={summary.baseCurrency}
                        />
                      </td>

                      <td className="ui-tabular px-3 py-2.5 text-right whitespace-nowrap text-text">
                        {h.weightPct}%
                      </td>

                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        {h.status === "OPEN" ? (
                          <DeltaIndicator
                            direction={getDeltaDirection(
                              h.unrealizedPriceReturnPct
                            )}
                            value={formatPercent(h.unrealizedPriceReturnPct, {
                              signed: true,
                            })}
                          />
                        ) : (
                          <span className="text-text-muted">—</span>
                        )}
                      </td>

                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        {h.status === "OPEN" ? (
                          <DeltaIndicator
                            direction={getDeltaDirection(
                              h.unrealizedFxImpactPct
                            )}
                            value={formatPercent(h.unrealizedFxImpactPct, {
                              signed: true,
                            })}
                          />
                        ) : (
                          <span className="text-text-muted">—</span>
                        )}
                      </td>

                      <td
                        className={`px-3 py-2.5 text-right whitespace-nowrap font-semibold ${
                          realizedDir === "up"
                            ? "text-success"
                            : realizedDir === "down"
                              ? "text-danger"
                              : "text-text-muted"
                        }`}
                      >
                        <MonetaryValue
                          amount={formatMoneyAmount(h.realizedPnlBase, {
                            signed: true,
                          })}
                          currency={summary.baseCurrency}
                          signed
                        />
                      </td>

                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => void handleInspectInstrument(h)}
                        >
                          Override
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {/* Shared InstrumentDrawer from S4 for per-user overrides & tags */}
      <InstrumentDrawer
        instrument={drawerInstrument}
        availableTags={tags}
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        onSaved={async () => {
          await fetchHoldings(filters);
        }}
      />
    </div>
  );
}
