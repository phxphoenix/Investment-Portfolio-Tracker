"use client";

import React from "react";
import type {
  AllocationDimension,
  AllocationSliceDto,
} from "@/features/analytics/contracts";
import {
  ALLOCATION_DIMENSION_LABELS,
  formatMoneyAmount,
} from "@/features/analytics/format";
import { Card, CardTitle, MonetaryValue } from "@/components/ui";

const DIMENSIONS: readonly AllocationDimension[] = [
  "assetClass",
  "mic",
  "exposureRegion",
  "currency",
  "account",
];

const RADIUS = 40;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS; // ~251.3274

const VIZ_STROKE_VARS: Record<AllocationSliceDto["colorIndex"], string> = {
  1: "var(--ui-viz-1)",
  2: "var(--ui-viz-2)",
  3: "var(--ui-viz-3)",
  4: "var(--ui-viz-4)",
  5: "var(--ui-viz-5)",
  6: "var(--ui-viz-6)",
};

const VIZ_DOT_CLASSES: Record<AllocationSliceDto["colorIndex"], string> = {
  1: "bg-viz-1",
  2: "bg-viz-2",
  3: "bg-viz-3",
  4: "bg-viz-4",
  5: "bg-viz-5",
  6: "bg-viz-6",
};

export interface AllocationDonutChartProps {
  allocations: Record<AllocationDimension, AllocationSliceDto[]>;
  dimension: AllocationDimension;
  onDimensionChange: (dimension: AllocationDimension) => void;
  baseCurrency: string;
}

export function AllocationDonutChart({
  allocations,
  dimension,
  onDimensionChange,
  baseCurrency,
}: AllocationDonutChartProps) {
  const slices = allocations[dimension] ?? [];
  const dimensionLabel = ALLOCATION_DIMENSION_LABELS[dimension];

  const segments = slices.reduce<
    Array<{
      slice: AllocationSliceDto;
      dashLength: number;
      dashOffset: number;
    }>
  >((acc, slice) => {
    const pct = Math.max(0, Number(slice.weightPct) || 0);
    const dashLength = (pct / 100) * CIRCUMFERENCE;
    const prevOffset =
      acc.length > 0
        ? acc[acc.length - 1]!.dashOffset - acc[acc.length - 1]!.dashLength
        : 0;
    acc.push({ slice, dashLength, dashOffset: prevOffset });
    return acc;
  }, []);

  const ariaSummary =
    slices.length > 0
      ? `Allocation by ${dimensionLabel}: ${slices
          .map((s) => `${s.label} ${s.weightPct}%`)
          .join(", ")}`
      : `No open positions for ${dimensionLabel} allocation`;

  return (
    <Card className="p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <CardTitle id="alloc-title">
          Allocation by {dimensionLabel} (100% Filtered Subset)
        </CardTitle>
      </div>

      <div
        role="tablist"
        aria-label="Allocation breakdown dimension"
        className="mb-4 flex flex-wrap gap-1.5"
      >
        {DIMENSIONS.map((dim) => {
          const active = dim === dimension;
          return (
            <button
              key={dim}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onDimensionChange(dim)}
              className={`min-h-11 rounded-sm border px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                active
                  ? "border-primary bg-primary-tint text-primary"
                  : "border-border-subtle bg-surface-muted text-text-muted hover:border-border hover:text-text"
              }`}
            >
              {ALLOCATION_DIMENSION_LABELS[dim]}
            </button>
          );
        })}
      </div>

      {slices.length === 0 ? (
        <p className="rounded-sm border border-dashed border-border-subtle bg-surface-muted p-6 text-center text-sm text-text-muted">
          No open holdings in the current filter subset to plot.
        </p>
      ) : (
        <div className="grid grid-cols-1 items-center gap-4 sm:grid-cols-[9.5rem_minmax(0,1fr)]">
          <svg
            className="mx-auto block h-36 w-36"
            viewBox="0 0 100 100"
            role="img"
            aria-label={ariaSummary}
          >
            <circle
              cx="50"
              cy="50"
              r={RADIUS}
              fill="none"
              stroke="var(--ui-surface-muted)"
              strokeWidth="14"
            />
            {segments.map(({ slice, dashLength, dashOffset }) => (
              <circle
                key={slice.key}
                cx="50"
                cy="50"
                r={RADIUS}
                fill="none"
                stroke={VIZ_STROKE_VARS[slice.colorIndex]}
                strokeWidth="14"
                strokeDasharray={`${dashLength.toFixed(2)} ${CIRCUMFERENCE.toFixed(2)}`}
                strokeDashoffset={dashOffset.toFixed(2)}
                transform="rotate(-90 50 50)"
              />
            ))}
            <text
              x="50"
              y="45"
              textAnchor="middle"
              fill="var(--ui-text-muted)"
              fontSize="9"
              fontWeight="700"
            >
              SUBSET
            </text>
            <text
              x="50"
              y="60"
              textAnchor="middle"
              fill="var(--ui-text)"
              fontFamily="var(--ui-font-mono)"
              fontSize="13"
              fontWeight="700"
            >
              100%
            </text>
          </svg>

          <ul className="m-0 grid list-none gap-1.5 p-0">
            {slices.map((slice) => (
              <li
                key={slice.key}
                className="flex items-center justify-between gap-2 rounded-sm bg-surface-muted px-2.5 py-1.5 text-xs"
              >
                <span className="inline-flex min-w-0 items-center gap-2 font-semibold text-text">
                  <span
                    aria-hidden="true"
                    className={`h-2.5 w-2.5 shrink-0 rounded-full ${VIZ_DOT_CLASSES[slice.colorIndex]}`}
                  />
                  <span className="truncate">{slice.label}</span>
                </span>
                <span className="flex shrink-0 items-center gap-3">
                  <MonetaryValue
                    amount={formatMoneyAmount(slice.valueBase)}
                    currency={baseCurrency}
                    className="hidden text-text-muted sm:inline"
                  />
                  <span className="ui-tabular font-bold text-text">
                    {slice.weightPct}%
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}
