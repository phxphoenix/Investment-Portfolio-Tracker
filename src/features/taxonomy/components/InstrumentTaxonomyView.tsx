"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Badge,
  Button,
  Card,
  CardContent,
  EmptyState,
  Input,
  Select,
  SkeletonLine,
} from "@/components/ui";
import { InstrumentDrawer } from "@/features/taxonomy/components/InstrumentDrawer";
import { TagChip } from "@/features/taxonomy/components/TagChip";
import { TagManagerCard } from "@/features/taxonomy/components/TagManagerCard";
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

export interface InstrumentTaxonomyViewProps {
  initialInstruments: EffectiveInstrumentDto[];
  initialTags: TagDto[];
  initialError?: string | null;
}

export function InstrumentTaxonomyView({
  initialInstruments,
  initialTags,
  initialError = null,
}: InstrumentTaxonomyViewProps) {
  const [instruments, setInstruments] =
    useState<EffectiveInstrumentDto[]>(initialInstruments);
  const [tags, setTags] = useState<TagDto[]>(initialTags);
  const [searchQuery, setSearchQuery] = useState("");
  const [assetClassFilter, setAssetClassFilter] = useState<string>("");
  const [micFilter, setMicFilter] = useState<string>("");
  const [activeTagId, setActiveTagId] = useState<string | null>(null);
  const [overriddenOnly, setOverriddenOnly] = useState(false);

  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(initialError);
  const [activeInstrument, setActiveInstrument] =
    useState<EffectiveInstrumentDto | null>(null);

  const isFirstMount = useRef(true);

  const fetchData = useCallback(
    async (opts?: {
      q?: string;
      assetClass?: string;
      mic?: string;
      tagId?: string | null;
      overriddenOnly?: boolean;
      refreshTags?: boolean;
    }) => {
      const q = opts?.q ?? searchQuery;
      const assetClass = opts?.assetClass ?? assetClassFilter;
      const mic = opts?.mic ?? micFilter;
      const tagId = opts?.tagId !== undefined ? opts.tagId : activeTagId;
      const ovOnly = opts?.overriddenOnly ?? overriddenOnly;

      setIsLoading(true);
      setErrorMsg(null);

      try {
        const params = new URLSearchParams();
        if (q.trim()) params.set("q", q.trim());
        if (assetClass) params.set("assetClass", assetClass);
        if (mic) params.set("mic", mic);
        if (tagId) params.set("tagId", tagId);
        if (ovOnly) params.set("overriddenOnly", "true");

        const queryString = params.toString();
        const instrUrl = queryString
          ? `/api/instruments?${queryString}`
          : "/api/instruments";

        const fetches: Promise<Response>[] = [fetch(instrUrl)];
        if (opts?.refreshTags) {
          fetches.push(fetch("/api/tags"));
        }

        const [instrRes, tagsRes] = await Promise.all(fetches);

        if (!instrRes || !instrRes.ok) {
          const errJson = await instrRes?.json().catch(() => null);
          setErrorMsg(
            errJson?.detail ??
              "Failed to load instruments from the Global Dictionary."
          );
          return;
        }

        const instrJson = await instrRes.json();
        setInstruments(instrJson.data?.items ?? []);

        if (tagsRes) {
          if (tagsRes.ok) {
            const tagsJson = await tagsRes.json();
            setTags(tagsJson.data?.items ?? []);
          }
        }
      } catch {
        setErrorMsg("Network error while loading instrument taxonomy.");
      } finally {
        setIsLoading(false);
      }
    },
    [searchQuery, assetClassFilter, micFilter, activeTagId, overriddenOnly]
  );

  useEffect(() => {
    if (isFirstMount.current) {
      isFirstMount.current = false;
      return;
    }
    const timer = setTimeout(() => {
      void fetchData();
    }, 180);
    return () => clearTimeout(timer);
  }, [searchQuery, assetClassFilter, micFilter, activeTagId, overriddenOnly, fetchData]);

  function handleResetFilters() {
    setSearchQuery("");
    setAssetClassFilter("");
    setMicFilter("");
    setActiveTagId(null);
    setOverriddenOnly(false);
  }

  const hasActiveFilters = Boolean(
    searchQuery.trim() ||
      assetClassFilter ||
      micFilter ||
      activeTagId ||
      overriddenOnly
  );

  const firstInstrument = instruments[0] ?? null;

  return (
    <div>
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="ui-eyebrow mb-0.5">
            Global Dictionary · Tenant-Isolated Overrides &amp; Tags
          </p>
          <h1 className="ui-page-title m-0 text-text">
            Instruments &amp; Custom Tags
          </h1>
        </div>
        {firstInstrument ? (
          <Button
            variant="primary"
            onClick={() => setActiveInstrument(firstInstrument)}
          >
            Edit {firstInstrument.ticker} Override
          </Button>
        ) : null}
      </header>

      <TagManagerCard
        tags={tags}
        activeTagId={activeTagId}
        onSelectTagFilter={(tagId) => setActiveTagId(tagId)}
        onTagsChanged={() => fetchData({ refreshTags: true })}
      />

      <Card className="mb-4">
        <CardContent className="p-4">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
            <div className="md:col-span-5">
              <label
                htmlFor="instrument-search"
                className="mb-1 block text-xs font-semibold text-text-muted"
              >
                Search Ticker, ISIN, Name or Alias
              </label>
              <Input
                id="instrument-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="e.g. VWCE.DE, IE00BK5BQT80, MSFT"
              />
            </div>

            <div className="md:col-span-2">
              <label
                htmlFor="filter-asset-class"
                className="mb-1 block text-xs font-semibold text-text-muted"
              >
                Asset Class
              </label>
              <Select
                id="filter-asset-class"
                value={assetClassFilter}
                onChange={(e) => setAssetClassFilter(e.target.value)}
              >
                <option value="">All Classes</option>
                {ASSET_CLASSES.map((cls) => (
                  <option key={cls} value={cls}>
                    {cls}
                  </option>
                ))}
              </Select>
            </div>

            <div className="md:col-span-2">
              <label
                htmlFor="filter-mic"
                className="mb-1 block text-xs font-semibold text-text-muted"
              >
                Market MIC
              </label>
              <Select
                id="filter-mic"
                value={micFilter}
                onChange={(e) => setMicFilter(e.target.value)}
              >
                <option value="">All Markets</option>
                {MARKET_MICS.map((mic) => (
                  <option key={mic} value={mic}>
                    {mic}
                  </option>
                ))}
              </Select>
            </div>

            <div className="flex flex-wrap items-end gap-2 md:col-span-3">
              <Button
                variant={overriddenOnly ? "primary" : "secondary"}
                size="sm"
                aria-pressed={overriddenOnly}
                onClick={() => setOverriddenOnly((prev) => !prev)}
              >
                Overridden Only
              </Button>
              {hasActiveFilters ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleResetFilters}
                >
                  Clear
                </Button>
              ) : null}
            </div>
          </div>
        </CardContent>
      </Card>

      {errorMsg ? (
        <div className="mb-4 space-y-3">
          <div
            role="alert"
            className="rounded-md border border-danger bg-danger-bg px-4 py-3 text-sm text-danger"
          >
            <strong className="block font-semibold">
              Dictionary Error
            </strong>
            <span>{errorMsg}</span>
          </div>
          <Button
            variant="primary"
            onClick={() => fetchData({ refreshTags: true })}
          >
            Reload Dictionary
          </Button>
        </div>
      ) : isLoading ? (
        <Card aria-busy="true" aria-live="polite">
          <CardContent className="space-y-3 p-4">
            <SkeletonLine className="h-10 w-full" />
            <SkeletonLine className="h-12 w-full" />
            <SkeletonLine className="h-12 w-full" />
            <SkeletonLine className="h-12 w-full" />
          </CardContent>
        </Card>
      ) : instruments.length === 0 ? (
        <EmptyState
          title="No Matching Instruments"
          description="Try searching by ticker (e.g. VWCE.DE, CDR.WA) or 12-character ISIN, or clear active taxonomy filters."
          action={
            <Button variant="primary" onClick={handleResetFilters}>
              Show All Instruments
            </Button>
          }
        />
      ) : (
        <Card>
          <CardContent className="p-0">
            <div className="w-full overflow-x-auto rounded-md">
              <table className="w-full border-collapse text-left text-[0.8125rem]">
                <thead>
                  <tr className="border-b border-border bg-surface-muted text-[0.6875rem] font-bold tracking-[0.05em] uppercase text-text-muted">
                    <th scope="col" className="px-3 py-2.5">
                      Ticker / ISIN
                    </th>
                    <th scope="col" className="px-3 py-2.5">
                      Listing MIC &amp; Country
                    </th>
                    <th scope="col" className="px-3 py-2.5">
                      Global Exposure
                    </th>
                    <th scope="col" className="px-3 py-2.5">
                      Your Override (RLS)
                    </th>
                    <th scope="col" className="px-3 py-2.5">
                      Your Tags
                    </th>
                    <th scope="col" className="px-3 py-2.5 text-right">
                      Action
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle">
                  {instruments.map((inst) => (
                    <tr
                      key={inst.id}
                      className="transition-colors hover:bg-surface-muted/40"
                    >
                      <td className="px-3 py-2.5">
                        <div className="ui-tabular font-bold text-text">
                          {inst.ticker}
                        </div>
                        <div className="text-xs text-text-muted">
                          {inst.displayName}
                        </div>
                        {inst.isin ? (
                          <div className="ui-tabular text-[0.75rem] text-text-muted">
                            {inst.isin}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="ui-tabular font-semibold text-text">
                          {inst.mic} · {inst.listingCountry} ({inst.currency})
                        </div>
                        <div className="text-xs text-text-muted">
                          {inst.assetClass}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-text">
                        {inst.globalDefaults.exposureRegion}
                      </td>
                      <td className="px-3 py-2.5">
                        {inst.hasOverride ? (
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <strong className="text-text">
                                {inst.override?.overrideExposureRegion ??
                                  inst.override?.overrideAssetClass ??
                                  inst.override?.aliasName ??
                                  "Custom Notes"}
                              </strong>
                              <Badge variant="ok">Overridden</Badge>
                            </div>
                            {inst.override?.aliasName ? (
                              <div className="text-xs text-text-muted">
                                Alias: {inst.override.aliasName}
                              </div>
                            ) : null}
                          </div>
                        ) : (
                          <span className="text-text-muted">
                            — (Using Global)
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        {inst.tags.length > 0 ? (
                          <div className="flex flex-wrap gap-1.5">
                            {inst.tags.map((tag) => (
                              <TagChip
                                key={tag.id}
                                name={tag.name}
                                colorToken={tag.colorToken}
                              />
                            ))}
                          </div>
                        ) : (
                          <span className="text-xs text-text-muted">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => setActiveInstrument(inst)}
                        >
                          Edit
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      <InstrumentDrawer
        instrument={activeInstrument}
        availableTags={tags}
        open={activeInstrument !== null}
        onClose={() => setActiveInstrument(null)}
        onSaved={async () => {
          await fetchData({ refreshTags: true });
        }}
      />
    </div>
  );
}
