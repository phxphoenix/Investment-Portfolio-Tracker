import React from "react";
import { cn } from "@/components/ui/cn";

export interface InputProps
  extends React.InputHTMLAttributes<HTMLInputElement> {
  hasError?: boolean;
  tabular?: boolean;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  function Input({ hasError, tabular, className, ...props }, ref) {
    return (
      <input
        ref={ref}
        aria-invalid={hasError ? "true" : props["aria-invalid"]}
        className={cn(
          "w-full min-h-11 rounded-sm border px-3 py-2 text-base text-text transition-colors placeholder:text-text-muted",
          hasError || props["aria-invalid"] === "true"
            ? "border-danger bg-danger-bg"
            : "border-border bg-bg focus:border-primary",
          tabular && "ui-tabular",
          className
        )}
        {...props}
      />
    );
  }
);

export interface SelectProps
  extends React.SelectHTMLAttributes<HTMLSelectElement> {
  hasError?: boolean;
}

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  function Select({ hasError, className, children, ...props }, ref) {
    return (
      <div className="relative w-full">
        <select
          ref={ref}
          aria-invalid={hasError ? "true" : props["aria-invalid"]}
          className={cn(
            "w-full min-h-11 appearance-none rounded-sm border py-2 pl-3 pr-9 text-base text-text transition-colors",
            hasError || props["aria-invalid"] === "true"
              ? "border-danger bg-danger-bg"
              : "border-border bg-bg focus:border-primary",
            className
          )}
          {...props}
        >
          {children}
        </select>
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </div>
    );
  }
);

export interface TextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  hasError?: boolean;
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  function Textarea({ hasError, className, ...props }, ref) {
    return (
      <textarea
        ref={ref}
        aria-invalid={hasError ? "true" : props["aria-invalid"]}
        className={cn(
          "w-full min-h-24 rounded-sm border px-3 py-2 text-base text-text transition-colors placeholder:text-text-muted",
          hasError || props["aria-invalid"] === "true"
            ? "border-danger bg-danger-bg"
            : "border-border bg-bg focus:border-primary",
          className
        )}
        {...props}
      />
    );
  }
);

export function Field({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label
        htmlFor={id}
        className="mb-1 block text-sm font-semibold text-text"
      >
        {label}
      </label>
      {children}
      {hint && !error ? (
        <p className="mt-1 text-[0.8125rem] text-text-muted">{hint}</p>
      ) : null}
      {error ? (
        <p
          id={`${id}-error`}
          aria-live="polite"
          className="mt-1 text-[0.8125rem] font-semibold text-danger"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}
