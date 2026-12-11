"use client";

import React from "react";
import { cn } from "@/components/ui/cn";
import type { TagColorToken } from "@/lib/contracts/common";

const COLOR_DOT_CLASSES: Record<TagColorToken, string> = {
  "viz-1": "bg-viz-1",
  "viz-2": "bg-viz-2",
  "viz-3": "bg-viz-3",
  "viz-4": "bg-viz-4",
  "viz-5": "bg-viz-5",
  "viz-6": "bg-viz-6",
};

export interface TagChipProps {
  name: string;
  colorToken: TagColorToken;
  count?: number;
  selected?: boolean;
  onClick?: () => void;
  className?: string;
}

export function TagChip({
  name,
  colorToken,
  count,
  selected = false,
  onClick,
  className,
}: TagChipProps) {
  const dotClass = COLOR_DOT_CLASSES[colorToken];
  const baseClass = cn(
    "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[0.8125rem] font-semibold transition-colors",
    selected
      ? "border-primary bg-primary-tint text-primary"
      : "border-border bg-surface-muted text-text",
    onClick && "min-h-11 cursor-pointer hover:border-primary",
    className
  );

  const content = (
    <>
      <span
        aria-hidden="true"
        className={cn("h-2 w-2 shrink-0 rounded-full", dotClass)}
      />
      <span>#{name}</span>
      {count !== undefined ? (
        <span className="ui-tabular text-xs text-text-muted">({count})</span>
      ) : null}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-pressed={selected}
        className={baseClass}
      >
        {content}
      </button>
    );
  }

  return <span className={baseClass}>{content}</span>;
}

export function getTagDotClass(colorToken: TagColorToken): string {
  return COLOR_DOT_CLASSES[colorToken];
}
