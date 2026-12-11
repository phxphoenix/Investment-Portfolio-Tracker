"use client";

import React, { useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { MonetaryValue } from "@/components/ui/MonetaryValue";
import type { TransactionDto } from "@/features/ledger/contracts";
import {
  type ApiProblemDetails,
  formatTotalDisplay,
  formatUtcDateTime,
  getTransactionBadgeVariant,
  parseProblemDetails,
} from "@/features/transactions-ui/types";

export interface DeleteTransactionModalProps {
  transaction: TransactionDto | null;
  baseCurrency?: string;
  onClose: () => void;
  onDeleted: (deletedId: string) => void;
}

function DeleteTransactionBody({
  transaction,
  baseCurrency,
  onClose,
  onDeleted,
}: {
  transaction: TransactionDto;
  baseCurrency: string;
  onClose: () => void;
  onDeleted: (deletedId: string) => void;
}) {
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState<ApiProblemDetails | null>(null);

  const handleConfirmDelete = async () => {
    if (isDeleting) return;
    setIsDeleting(true);
    setError(null);

    try {
      const response = await fetch(`/api/transactions/${transaction.id}`, {
        method: "DELETE",
        headers: { Accept: "application/json" },
      });

      if (!response.ok) {
        const problem = await parseProblemDetails(response);
        setError(problem);
        return;
      }

      onDeleted(transaction.id);
      onClose();
    } catch {
      setError({
        status: 0,
        code: "NETWORK_ERROR",
        title: "Network Error",
        detail: "Could not delete transaction. Check your connection and retry.",
      });
    } finally {
      setIsDeleting(false);
    }
  };

  const totalDisplay = formatTotalDisplay(transaction);

  return (
    <div className="grid gap-4">
      <div className="rounded-md border border-border-subtle bg-surface-muted p-3 text-sm">
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <Badge variant={getTransactionBadgeVariant(transaction.type)}>
            {transaction.type}
          </Badge>
          <span className="ui-tabular text-xs text-text-muted">
            {formatUtcDateTime(transaction.executedAt)} UTC
          </span>
        </div>
        <p className="m-0 font-semibold text-text">
          <span className="ui-tabular">{transaction.instrumentTicker}</span>{" "}
          <span className="text-text-muted">· {transaction.accountName}</span>
        </p>
        {transaction.type !== "SPLIT" ? (
          <p className="mt-1 mb-0 text-xs text-text-muted">
            Total:{" "}
            <MonetaryValue
              amount={totalDisplay.amount}
              currency={baseCurrency}
              signed={totalDisplay.signed}
              className="font-semibold text-text"
            />
          </p>
        ) : null}
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-md border border-danger bg-danger-bg p-3 text-sm text-danger"
        >
          <p className="m-0 font-bold">
            {error.status > 0 ? `${error.status} ` : ""}
            {error.title} — <span className="ui-tabular">{error.code}</span>
          </p>
          <p className="mt-1 mb-0">{error.detail}</p>
        </div>
      ) : null}

      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" onClick={onClose} disabled={isDeleting}>
          Cancel
        </Button>
        <Button
          variant="danger"
          onClick={handleConfirmDelete}
          isLoading={isDeleting}
        >
          Confirm Delete
        </Button>
      </div>
    </div>
  );
}

export function DeleteTransactionModal({
  transaction,
  baseCurrency = "PLN",
  onClose,
  onDeleted,
}: DeleteTransactionModalProps) {
  return (
    <Modal
      open={Boolean(transaction)}
      onClose={onClose}
      title="Delete Transaction"
      description="Deleting a ledger entry replays chronological lot integrity. If a later SELL depends on this lot, the server will reject the deletion."
    >
      {transaction ? (
        <DeleteTransactionBody
          key={transaction.id}
          transaction={transaction}
          baseCurrency={baseCurrency}
          onClose={onClose}
          onDeleted={onDeleted}
        />
      ) : null}
    </Modal>
  );
}
