import React from "react";
import { cn } from "@/components/ui/cn";

export function SkeletonLine({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "h-4 w-full animate-pulse rounded-sm bg-surface-muted",
        className
      )}
    />
  );
}

export function SkeletonInput({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "h-11 w-full animate-pulse rounded-sm bg-surface-muted",
        className
      )}
    />
  );
}

export function SkeletonCard({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "h-28 w-full animate-pulse rounded-md border border-border-subtle bg-surface-muted",
        className
      )}
    />
  );
}
