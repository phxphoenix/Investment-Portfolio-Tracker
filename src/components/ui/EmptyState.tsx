import React from "react";
import { cn } from "@/components/ui/cn";

export interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
  className?: string;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center rounded-md border border-dashed border-border bg-surface-muted px-6 py-10 text-center",
        className
      )}
    >
      {icon ? (
        <div className="mb-3 text-text-muted" aria-hidden="true">
          {icon}
        </div>
      ) : null}
      <h2 className="m-0 mb-1.5 text-[1.0625rem] font-semibold text-text">
        {title}
      </h2>
      <p className="m-0 mb-5 max-w-[46ch] text-sm text-text-muted">
        {description}
      </p>
      {action ? <div className="flex flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
  );
}
