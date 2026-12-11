import React from "react";
import { cn } from "@/components/ui/cn";

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "md" | "sm";
  fullWidth?: boolean;
  isLoading?: boolean;
}

const variantClasses: Record<NonNullable<ButtonProps["variant"]>, string> = {
  primary:
    "bg-primary border-primary text-primary-fg hover:bg-primary-hover",
  secondary:
    "bg-surface-muted border-border text-text hover:border-primary",
  ghost:
    "bg-transparent border-transparent text-text-muted hover:bg-surface-muted hover:text-text",
  danger:
    "bg-danger-bg border-danger text-danger hover:opacity-90",
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  function Button(
    {
      variant = "secondary",
      size = "md",
      fullWidth = false,
      isLoading = false,
      disabled,
      className,
      children,
      type = "button",
      ...props
    },
    ref
  ) {
    return (
      <button
        ref={ref}
        type={type}
        disabled={disabled || isLoading}
        aria-busy={isLoading || undefined}
        className={cn(
          "inline-flex items-center justify-center gap-2 min-h-11 min-w-11 rounded-sm border font-sans font-semibold transition-colors cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed",
          size === "sm" ? "px-3 py-1.5 text-sm" : "px-4 py-2 text-[0.9375rem]",
          variantClasses[variant],
          fullWidth && "w-full",
          className
        )}
        {...props}
      >
        {isLoading ? (
          <span
            aria-hidden="true"
            className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent"
          />
        ) : null}
        {children}
      </button>
    );
  }
);
