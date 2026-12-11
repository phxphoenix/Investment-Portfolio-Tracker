import React from "react";
import { cn } from "@/components/ui/cn";

export function DeltaIndicator({
  direction,
  value,
  asBadge = false,
  className,
}: {
  direction: "up" | "down" | "flat";
  value: string;
  asBadge?: boolean;
  className?: string;
}) {
  const arrow = direction === "up" ? "▲" : direction === "down" ? "▼" : "•";
  const tone =
    direction === "up"
      ? asBadge
        ? "bg-success-bg text-success"
        : "text-success"
      : direction === "down"
        ? asBadge
          ? "bg-danger-bg text-danger"
          : "text-danger"
        : asBadge
          ? "bg-surface-muted text-text-muted"
          : "text-text-muted";

  return (
    <span
      className={cn(
        "ui-tabular inline-flex items-center gap-1 font-bold",
        asBadge && "rounded-full px-2 py-0.5 text-xs",
        tone,
        className
      )}
    >
      <span aria-hidden="true">{arrow}</span>
      <span>{value}</span>
    </span>
  );
}
