"use client";

import React from "react";
import type { AnalyticsKpisDto } from "@/features/analytics/contracts";
import {
  formatMoneyAmount,
  formatPercent,
  getDeltaDirection,
} from "@/features/analytics/format";
import { Card, CardTitle, DeltaIndicator, MonetaryValue } from "@/components/ui";

export interface PriceVsFxCardProps {
  kpis: AnalyticsKpisDto;
  baseCurrency: string;
}

export function PriceVsFxCard({ kpis, baseCurrency }: PriceVsFxCardProps) {
  const priceDir = getDeltaDirection(kpis.totalUnrealizedPriceReturnBase);
  const fxDir = getDeltaDirection(kpis.totalUnrealizedFxImpactBase);

  const absPrice = Math.abs(Number(kpis.totalUnrealizedPriceReturnBase) || 0);
  const absFx = Math.abs(Number(kpis.totalUnrealizedFxImpactBase) || 0);
  const absSum = absPrice + absFx;

  const priceBarPct = absSum > 0 ? Math.round((absPrice / absSum) * 100) : 50;
  const fxBarPct = absSum > 0 ? 100 - priceBarPct : 50;

  return (
    <Card className="p-4">
      <CardTitle id="decomp-title" className="mb-3">
        Unrealized P&amp;L: Price Return vs. FX Impact
      </CardTitle>

      <div className="mb-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div className="rounded-sm border border-border-subtle bg-surface-muted px-3 py-2.5">
          <div className="mb-1 flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="inline-block h-2.5 w-2.5 rounded-xs bg-success"
            />
            <p className="m-0 text-[11px] font-bold tracking-wider uppercase text-text-muted">
              Price Return (Native · Solid)
            </p>
          </div>
          <p
            className={`my-1.5 text-xl font-bold tracking-tight ${
              priceDir === "up"
                ? "text-success"
                : priceDir === "down"
                  ? "text-danger"
                  : "text-text"
            }`}
          >
            <MonetaryValue
              amount={formatMoneyAmount(kpis.totalUnrealizedPriceReturnBase, {
                signed: true,
              })}
              currency={baseCurrency}
              signed
            />
          </p>
          <DeltaIndicator
            direction={priceDir}
            value={formatPercent(kpis.totalUnrealizedPriceReturnPct, {
              signed: true,
            })}
            asBadge
          />
        </div>

        <div className="rounded-sm border border-dashed border-border bg-surface-muted px-3 py-2.5">
          <div className="mb-1 flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="inline-block h-2.5 w-2.5 rounded-xs border-2 border-viz-1 bg-transparent"
            />
            <p className="m-0 text-[11px] font-bold tracking-wider uppercase text-text-muted">
              FX Impact (→{baseCurrency} · Outlined)
            </p>
          </div>
          <p
            className={`my-1.5 text-xl font-bold tracking-tight ${
              fxDir === "up"
                ? "text-success"
                : fxDir === "down"
                  ? "text-danger"
                  : "text-text"
            }`}
          >
            <MonetaryValue
              amount={formatMoneyAmount(kpis.totalUnrealizedFxImpactBase, {
                signed: true,
              })}
              currency={baseCurrency}
              signed
            />
          </p>
          <DeltaIndicator
            direction={fxDir}
            value={formatPercent(kpis.totalUnrealizedFxImpactPct, {
              signed: true,
            })}
            asBadge
          />
        </div>
      </div>

      {/* Visual Decomposition Bar: solid Price Return vs. outlined/striped FX Impact */}
      <div
        role="img"
        aria-label={`Price return ${formatPercent(kpis.totalUnrealizedPriceReturnPct, { signed: true })} (${priceBarPct}% of magnitude) vs FX impact ${formatPercent(kpis.totalUnrealizedFxImpactPct, { signed: true })} (${fxBarPct}% of magnitude)`}
        className="mb-3 flex h-3 w-full overflow-hidden rounded-full border border-border bg-bg"
      >
        <div
          style={{ width: `${priceBarPct}%` }}
          className={
            priceDir === "down"
              ? "h-full bg-danger"
              : "h-full bg-success"
          }
        />
        <div
          style={{
            width: `${fxBarPct}%`,
            backgroundImage:
              "repeating-linear-gradient(45deg, var(--ui-fx-color) 0px, var(--ui-fx-color) 3px, transparent 3px, transparent 6px)",
          }}
          className="h-full border-l-2 border-bg"
        />
      </div>

      <p className="m-0 text-xs text-text-muted">
        Total Unrealized P&amp;L (
        <MonetaryValue
          amount={formatMoneyAmount(kpis.totalUnrealizedPnlBase, {
            signed: true,
          })}
          currency={baseCurrency}
          signed
          className="font-semibold text-text"
        />
        ) = Price Return + FX Impact using fixed-point decimal precision.
      </p>
    </Card>
  );
}
