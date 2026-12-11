"use client";

import { Eye, EyeOff, LogOut, Moon, ShieldCheck, Sun, TrendingUp } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { usePrivacyMode } from "@/components/shell/PrivacyModeContext";
import { useTheme } from "@/components/shell/ThemeContext";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";

export interface ShellUserSummary {
  id: string;
  name: string;
  email: string;
  role: "USER" | "ADMIN";
  baseCurrency?: string;
}

export function TopBar({ user }: { user?: ShellUserSummary | null }) {
  const { theme, toggleTheme } = useTheme();
  const { isPrivacyMode, togglePrivacyMode } = usePrivacyMode();
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await fetch("/api/auth/sign-out", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
    } finally {
      router.push("/login");
      router.refresh();
      setSigningOut(false);
    }
  }

  return (
    <header
      className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-surface px-4 py-2"
      style={{ paddingTop: "calc(0.5rem + env(safe-area-inset-top, 0px))" }}
    >
      <div className="flex min-w-0 items-center gap-2">
        <Link
          href="/"
          className="inline-flex items-center gap-2 font-bold text-text no-underline lg:hidden"
        >
          <span
            aria-hidden="true"
            className="inline-flex h-8 w-8 items-center justify-center rounded-sm border border-primary bg-primary-tint text-primary"
          >
            <TrendingUp className="h-4 w-4" strokeWidth={1.75} />
          </span>
          <span className="truncate text-sm">Portfolio Ledger</span>
        </Link>

        {user ? (
          <div className="hidden min-w-0 items-center gap-2 sm:flex">
            <span className="truncate text-xs font-semibold text-text-muted">
              {user.name}
            </span>
            {user.role === "ADMIN" ? (
              <Badge variant="warn">ADMIN · Privacy-by-Design</Badge>
            ) : (
              <Badge variant="ok">
                {user.baseCurrency ?? "PLN"} Base
              </Badge>
            )}
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          variant={isPrivacyMode ? "primary" : "secondary"}
          size="sm"
          onClick={togglePrivacyMode}
          aria-pressed={isPrivacyMode}
          aria-label={
            isPrivacyMode
              ? "Privacy: Masked — disable privacy mode"
              : "Privacy: Off — enable privacy mode"
          }
        >
          {isPrivacyMode ? (
            <EyeOff className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
          ) : (
            <Eye className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
          )}
          <span className="hidden sm:inline">
            {isPrivacyMode ? "Privacy: Masked" : "Privacy: Off"}
          </span>
        </Button>

        <Button
          variant="secondary"
          size="sm"
          onClick={toggleTheme}
          aria-pressed={theme === "dark"}
          aria-label={
            theme === "dark"
              ? "Dark — switch to light theme"
              : "Light — switch to dark theme"
          }
        >
          {theme === "dark" ? (
            <Moon className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
          ) : (
            <Sun className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
          )}
          <span className="hidden sm:inline">
            {theme === "dark" ? "Dark" : "Light"}
          </span>
        </Button>

        {user ? (
          <>
            <Link
              href="/settings/security"
              aria-label="Security settings"
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-sm border border-border bg-surface-muted px-2.5 text-text no-underline hover:border-primary lg:hidden"
            >
              <ShieldCheck className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
            </Link>
            <Button
              variant="secondary"
              size="sm"
              onClick={handleSignOut}
              isLoading={signingOut}
              aria-label="Sign out"
            >
              <LogOut className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
              <span className="hidden sm:inline">Sign Out</span>
            </Button>
          </>
        ) : (
          <Link
            href="/login"
            className="inline-flex min-h-11 items-center rounded-sm border border-primary bg-primary px-3 text-sm font-semibold text-primary-fg no-underline hover:bg-primary-hover"
          >
            Sign In
          </Link>
        )}
      </div>
    </header>
  );
}
