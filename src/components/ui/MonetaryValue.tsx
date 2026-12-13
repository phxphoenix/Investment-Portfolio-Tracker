"use client";

import React from "react";
import { usePrivacyMode } from "@/components/shell/PrivacyModeContext";
import { cn } from "@/components/ui/cn";

export interface MonetaryValueProps {
  amount: string | number;
  currency?: string;
  signed?: boolean;
  suffix?: string;
  className?: string;
}

export function MonetaryValue({
  amount,
  currency,
  signed = false,
  suffix,
  className,
}: MonetaryValueProps) {
  const { isPrivacyMode } = usePrivacyMode();
  const raw = String(amount).trim();

  if (isPrivacyMode) {
    let prefix = "";
    if (signed) {
      if (raw.startsWith("+")) prefix = "+";
      else if (raw.startsWith("-")) prefix = "-";
    }
    const masked = [
      `${prefix}***`,
      currency ? currency : null,
      suffix ? suffix : null,
    ]
      .filter(Boolean)
      .join(" ");

    return (
      <span
        className={cn("ui-tabular", className)}
        aria-label="Hidden in privacy mode"
        data-testid="monetary-masked"
      >
        {masked}
      </span>
    );
  }

  const formatted = [raw, currency ? currency : null, suffix ? suffix : null]
    .filter(Boolean)
    .join(" ");

  return <span className={cn("ui-tabular", className)}>{formatted}</span>;
}

export const MoneyValue = MonetaryValue;
