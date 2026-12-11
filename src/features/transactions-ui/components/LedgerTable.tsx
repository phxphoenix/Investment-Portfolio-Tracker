"use client";

import React from "react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { MonetaryValue } from "@/components/ui/MonetaryValue";
import { SkeletonLine } from "@/components/ui/Skeleton";
import type { TransactionDto } from "@/features/ledger/contracts";
import {
  formatSplitRatio,
  formatTotalDisplay,
  formatUtcDateTime,
  getTransactionBadgeVariant,
} from "@/features/transactions-ui/types";

export interface LedgerTableProps {
  transactions: TransactionDto[];
  baseCurrency?: string;
  isLoading?: boolean;
  onEdit: (tx: TransactionDto) => void;
  onDelete: (tx: TransactionDto) => void;
}

export function LedgerTableSkeleton() {
  return (
    <section
      aria-label="Loading transaction ledger"
      aria-busy="true"
      aria-live="polite"
      className="overflow-hidden rounded-md border border-border bg-surface"
    >
      <div className="border-b border-border bg-surface-muted px-3 py-2.5">
        <SkeletonLine className="h-3.5 w-48" />
      </div>
      <div className="grid gap-2 p-3">
        {Array.from({ length: 6 }).map((_, idx) => (
          <div
            key={idx}
            className="grid grid-cols-5 items-center gap-3 rounded-sm border border-border-subtle bg-bg/40 px-3 py-3"
          >
            <SkeletonLine className="h-4 w-28" />
            <SkeletonLine className="h-5 w-16 rounded-full" />
            <SkeletonLine className="h-4 w-24" />
            <SkeletonLine className="h-4 w-20 justify-self-end" />
            <SkeletonLine className="h-4 w-24 justify-self-end" />
          </div>
        ))}
      </div>
    </section>
  );
}

export function LedgerTable({
  transactions,
  baseCurrency = "PLN",
  isLoading = false,
  onEdit,
  onDelete,
}: LedgerTableProps) {
  if (isLoading) {
    return <LedgerTableSkeleton />;
  }

  return (
    <section
      aria-label="Chronological transaction ledger"
      className="overflow-hidden rounded-md border border-border bg-surface"
    >
      <div className="w-full overflow-x-auto">
        <table className="w-full border-collapse text-left text-[0.8125rem]">
          <thead>
            <tr className="border-b border-border bg-surface-muted text-[0.6875rem] font-bold tracking-[0.05em] text-text-muted uppercase">
              <th scope="col" className="px-3 py-2.5 whitespace-nowrap">
                Executed (UTC)
              </th>
              <th scope="col" className="px-3 py-2.5 whitespace-nowrap">
                Type
              </th>
              <th scope="col" className="px-3 py-2.5 whitespace-nowrap">
                Instrument
              </th>
              <th scope="col" className="px-3 py-2.5 whitespace-nowrap">
                Account
              </th>
              <th scope="col" className="px-3 py-2.5 text-right whitespace-nowrap">
                Quantity / Ratio
              </th>
              <th scope="col" className="px-3 py-2.5 text-right whitespace-nowrap">
                Unit Price
              </th>
              <th scope="col" className="px-3 py-2.5 text-right whitespace-nowrap">
                FX → {baseCurrency}
              </th>
              <th scope="col" className="px-3 py-2.5 text-right whitespace-nowrap">
                Fee
              </th>
              <th scope="col" className="px-3 py-2.5 text-right whitespace-nowrap">
                Total ({baseCurrency})
              </th>
              <th scope="col" className="px-3 py-2.5 text-right whitespace-nowrap">
                Actions
              </th>
            </tr>
          </thead>
          <tbody>
            {transactions.map((tx) => {
              const isSplit = tx.type === "SPLIT";
              const isBuyOrSell = tx.type === "BUY" || tx.type === "SELL";
              const totalDisplay = formatTotalDisplay(tx);
              const feeNum = Number(tx.fee);
              const formattedDate = formatUtcDateTime(tx.executedAt);

              return (
                <tr
                  key={tx.id}
                  className="border-b border-border-subtle last:border-b-0 hover:bg-surface-muted/40"
                >
                  <td className="ui-tabular px-3 py-2.5 whitespace-nowrap text-text">
                    {formattedDate}
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    <Badge variant={getTransactionBadgeVariant(tx.type)}>
                      {tx.type}
                    </Badge>
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    <div className="ui-tabular font-semibold text-text">
                      {tx.instrumentTicker} · {tx.instrumentMic}
                    </div>
                    {tx.instrumentIsin ? (
                      <div className="ui-tabular text-[0.75rem] text-text-muted">
                        {tx.instrumentIsin}
                      </div>
                    ) : null}
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    <span className="inline-flex rounded-sm border border-border-subtle bg-surface-muted px-2 py-0.5 text-xs font-semibold text-text">
                      {tx.accountName}
                    </span>
                  </td>
                  <td className="ui-tabular px-3 py-2.5 text-right whitespace-nowrap text-text">
                    {isSplit
                      ? formatSplitRatio(tx.splitRatio)
                      : isBuyOrSell
                        ? tx.quantity
                        : "—"}
                  </td>
                  <td className="px-3 py-2.5 text-right whitespace-nowrap text-text">
                    {isSplit ? (
                      <span className="ui-tabular text-text-muted">—</span>
                    ) : (
                      <MonetaryValue amount={tx.unitPrice} currency={tx.currency} />
                    )}
                  </td>
                  <td className="ui-tabular px-3 py-2.5 text-right whitespace-nowrap text-text">
                    {isSplit ? "—" : tx.fxRateToBase}
                  </td>
                  <td className="px-3 py-2.5 text-right whitespace-nowrap text-text-muted">
                    {isSplit || feeNum === 0 ? (
                      <span className="ui-tabular">—</span>
                    ) : (
                      <MonetaryValue amount={tx.fee} currency={tx.currency} />
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right whitespace-nowrap font-semibold text-text">
                    {isSplit ? (
                      <span className="ui-tabular text-text-muted">
                        Cost unchanged
                      </span>
                    ) : (
                      <MonetaryValue
                        amount={totalDisplay.amount}
                        currency={baseCurrency}
                        signed={totalDisplay.signed}
                        className={
                          tx.type === "DIVIDEND"
                            ? "text-success"
                            : tx.type === "WHT" || tx.type === "FEE"
                              ? "text-danger"
                              : "text-text"
                        }
                      />
                    )}
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    <div className="inline-flex items-center justify-end gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => onEdit(tx)}
                        aria-label={`Edit ${tx.type} ${tx.instrumentTicker} on ${formattedDate}`}
                      >
                        Edit
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-danger hover:bg-danger-bg hover:text-danger"
                        onClick={() => onDelete(tx)}
                        aria-label={`Delete ${tx.type} ${tx.instrumentTicker} on ${formattedDate}`}
                      >
                        Delete
                      </Button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
