import React from "react";
import { cn } from "@/components/ui/cn";

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: "ok" | "warn" | "err" | "neutral" | "fx";
}

const badgeVariants: Record<NonNullable<BadgeProps["variant"]>, string> = {
  ok: "bg-success-bg text-success border-transparent",
  warn: "bg-warning-bg text-warning border-transparent",
  err: "bg-danger-bg text-danger border-transparent",
  neutral: "bg-surface-muted text-text-muted border-border-subtle",
  fx: "bg-surface-muted text-fx border-border-subtle",
};

export function Badge({
  variant = "neutral",
  className,
  children,
  ...props
}: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-bold",
        badgeVariants[variant],
        className
      )}
      {...props}
    >
      {children}
    </span>
  );
}
