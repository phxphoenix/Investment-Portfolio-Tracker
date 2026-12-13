"use client";

import { AlertCircle, CheckCircle2, Lock, Moon, Shield, Sun, TrendingUp } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import React, { useState } from "react";
import { useTheme } from "@/components/shell/ThemeContext";
import { Badge, Button, Card, Field, Input } from "@/components/ui";
import type { ProblemDetails } from "@/lib/contracts/common";

export interface AuthAccessViewProps {
  initialMode: "login" | "register";
  inviteOnly: boolean;
}

export function AuthAccessView({
  initialMode,
  inviteOnly,
}: AuthAccessViewProps) {
  const router = useRouter();
  const { theme, toggleTheme } = useTheme();
  const [mode, setMode] = useState<"login" | "register">(initialMode);

  // Register form state
  const [inviteCode, setInviteCode] = useState("");
  const [regName, setRegName] = useState("");
  const [regEmail, setRegEmail] = useState("");
  const [regPassword, setRegPassword] = useState("");

  // Login form state
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");

  // Feedback state
  const [submitting, setSubmitting] = useState(false);
  const [bannerError, setBannerError] = useState<{
    title: string;
    detail: string;
    code?: string;
  } | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  function clearErrors() {
    setBannerError(null);
    setFieldErrors({});
  }

  function switchMode(nextMode: "login" | "register") {
    setMode(nextMode);
    clearErrors();
  }

  async function handleRegister(event: React.FormEvent) {
    event.preventDefault();
    if (submitting) return;
    clearErrors();

    const clientErrors: Record<string, string> = {};
    if (inviteOnly && !inviteCode.trim()) {
      clientErrors.inviteCode = "Invite code is required.";
    }
    if (regName.trim().length < 2) {
      clientErrors.name = "Display name must be at least 2 characters.";
    }
    if (!regEmail.trim().includes("@")) {
      clientErrors.email = "Enter a valid email address.";
    }
    if (regPassword.length < 12) {
      clientErrors.password = "Password must be at least 12 characters.";
    }
    if (Object.keys(clientErrors).length > 0) {
      setFieldErrors(clientErrors);
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          inviteCode: inviteCode.trim() || undefined,
          name: regName.trim(),
          email: regEmail.trim(),
          password: regPassword,
        }),
      });

      if (!response.ok) {
        const problem = (await response.json().catch(() => null)) as ProblemDetails | null;
        const nextFieldErrors: Record<string, string> = {};
        if (problem?.errors) {
          for (const item of problem.errors) {
            const key = item.pointer.replace(/^\//, "");
            if (key) nextFieldErrors[key] = item.message;
          }
        }
        setFieldErrors(nextFieldErrors);
        setBannerError({
          title: problem?.title ?? `${response.status} Registration Rejected`,
          detail:
            problem?.detail ??
            "Unable to register with the supplied information.",
          code: problem?.code,
        });
        return;
      }

      router.push("/");
      router.refresh();
    } catch {
      setBannerError({
        title: "Network Error",
        detail: "Could not reach the authentication server. Please retry.",
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLogin(event: React.FormEvent) {
    event.preventDefault();
    if (submitting) return;
    clearErrors();

    const clientErrors: Record<string, string> = {};
    if (!loginEmail.trim().includes("@")) {
      clientErrors.email = "Enter a valid email address.";
    }
    if (!loginPassword) {
      clientErrors.password = "Password is required.";
    }
    if (Object.keys(clientErrors).length > 0) {
      setFieldErrors(clientErrors);
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch("/api/auth/sign-in/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: loginEmail.trim(),
          password: loginPassword,
        }),
      });

      if (!response.ok) {
        const errBody = (await response.json().catch(() => null)) as {
          message?: string;
          code?: string;
        } | null;
        setBannerError({
          title:
            response.status === 403
              ? "Access Denied"
              : "Sign In Failed",
          detail:
            errBody?.message ??
            "Invalid email or password. Please verify your credentials.",
          code: errBody?.code,
        });
        return;
      }

      router.push("/");
      router.refresh();
    } catch {
      setBannerError({
        title: "Network Error",
        detail: "Could not reach the authentication server. Please retry.",
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-dvh bg-bg text-text">
      <header className="flex items-center justify-between border-b border-border-subtle bg-surface px-4 py-2">
        <div className="flex items-center gap-2 font-bold text-text">
          <span
            aria-hidden="true"
            className="inline-flex h-8 w-8 items-center justify-center rounded-sm border border-primary bg-primary-tint text-primary"
          >
            <TrendingUp className="h-4 w-4" strokeWidth={1.75} />
          </span>
          <span>Portfolio Ledger</span>
        </div>

        <Button
          variant="secondary"
          size="sm"
          onClick={toggleTheme}
          aria-pressed={theme === "dark"}
          aria-label={
            theme === "dark"
              ? "Theme: Dark — switch to light theme"
              : "Theme: Light — switch to dark theme"
          }
        >
          {theme === "dark" ? (
            <Moon className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
          ) : (
            <Sun className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
          )}
          <span>Theme: {theme === "dark" ? "Dark" : "Light"}</span>
        </Button>
      </header>

      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto grid max-w-[68rem] grid-cols-1 items-start gap-6 px-4 py-8 lg:grid-cols-[1fr_1.15fr] lg:px-6 lg:py-12 focus:outline-none"
      >
        {/* Left Context Rail */}
        <Card aria-labelledby="auth-hero-title">
          <p className="ui-eyebrow mb-1">
            Invite-Only Access · Tenant RLS Isolation
          </p>
          <h1
            id="auth-hero-title"
            className="m-0 mb-2 font-display text-[1.625rem] font-bold leading-[1.2] tracking-[-0.025em] text-text"
          >
            Multi-broker clarity with zero cross-tenant leakage.
          </h1>
          <p className="m-0 mb-4 max-w-[60ch] text-[0.9375rem] text-text-muted">
            Track GPW, Xetra, NYSE, NASDAQ, and Crypto lots in one immutable
            ledger with PostgreSQL Row-Level Security and Privacy-by-Design
            governance.
          </p>

          <div className="mb-4 flex flex-wrap gap-2">
            <Badge variant={inviteOnly ? "ok" : "neutral"}>
              {inviteOnly ? "Invite Gate: Active" : "Registration: Open"}
            </Badge>
            <Badge variant="warn">Phase 1.5: OAuth &amp; 2FA Ready</Badge>
          </div>

          <ul className="m-0 grid list-none gap-2.5 p-0">
            <li className="flex gap-2.5 rounded-sm border border-border-subtle bg-surface-muted p-3 text-sm">
              <Lock
                className="mt-0.5 h-[1.125rem] w-[1.125rem] shrink-0 text-primary"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <div>
                <strong className="block font-semibold text-text">
                  Hard PostgreSQL RLS
                </strong>
                <span className="text-[0.8125rem] text-text-muted">
                  Every account, transaction, and tag row is locked to your
                  tenant UUID.
                </span>
              </div>
            </li>
            <li className="flex gap-2.5 rounded-sm border border-border-subtle bg-surface-muted p-3 text-sm">
              <Shield
                className="mt-0.5 h-[1.125rem] w-[1.125rem] shrink-0 text-primary"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <div>
                <strong className="block font-semibold text-text">
                  Privacy-by-Design Admin
                </strong>
                <span className="text-[0.8125rem] text-text-muted">
                  Administrators manage global instruments &amp; sync health with
                  zero access to your holdings.
                </span>
              </div>
            </li>
            <li className="flex gap-2.5 rounded-sm border border-border-subtle bg-surface-muted p-3 text-sm">
              <CheckCircle2
                className="mt-0.5 h-[1.125rem] w-[1.125rem] shrink-0 text-primary"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <div>
                <strong className="block font-semibold text-text">
                  Instant Starter Accounts
                </strong>
                <span className="text-[0.8125rem] text-text-muted">
                  Registration seeds XTB, mBank, IKE, IKZE, and Crypto logical
                  accounts in PLN.
                </span>
              </div>
            </li>
          </ul>
        </Card>

        {/* Right Interactive Auth Card */}
        <Card aria-labelledby="auth-form-title">
          <div
            role="tablist"
            aria-label="Authentication mode"
            className="mb-4 grid grid-cols-2 gap-1.5 rounded-sm border border-border-subtle bg-surface-muted p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === "register"}
              onClick={() => switchMode("register")}
              className={`min-h-11 rounded-sm border px-3 text-sm font-semibold transition-colors cursor-pointer ${
                mode === "register"
                  ? "border-border bg-surface text-text"
                  : "border-transparent bg-transparent text-text-muted hover:text-text"
              }`}
            >
              Register {inviteOnly ? "(Invite)" : ""}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "login"}
              onClick={() => switchMode("login")}
              className={`min-h-11 rounded-sm border px-3 text-sm font-semibold transition-colors cursor-pointer ${
                mode === "login"
                  ? "border-border bg-surface text-text"
                  : "border-transparent bg-transparent text-text-muted hover:text-text"
              }`}
            >
              Sign In
            </button>
          </div>

          <h2
            id="auth-form-title"
            className="m-0 mb-1 text-[1.0625rem] font-semibold tracking-[-0.015em] text-text"
          >
            {mode === "register"
              ? inviteOnly
                ? "Create Invite-Gated Account"
                : "Create Portfolio Account"
              : "Sign In to Portfolio"}
          </h2>
          <p className="m-0 mb-4 text-sm text-text-muted">
            {mode === "register"
              ? inviteOnly
                ? "Enter your single-use invite code issued by an administrator."
                : "Create your account and seed starter broker accounts in PLN."
              : "Authenticate with your email and password."}
          </p>

          {bannerError ? (
            <div
              role="alert"
              className="mb-4 flex items-start gap-3 rounded-sm border border-danger bg-danger-bg p-3.5 text-sm text-danger"
            >
              <AlertCircle
                className="mt-0.5 h-5 w-5 shrink-0"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <div>
                <strong className="block font-bold">{bannerError.title}</strong>
                <span>{bannerError.detail}</span>
                {bannerError.code ? (
                  <span className="ui-tabular mt-0.5 block text-xs">
                    Code: {bannerError.code}
                  </span>
                ) : null}
              </div>
            </div>
          ) : null}

          {mode === "register" ? (
            <form onSubmit={handleRegister} noValidate className="grid gap-3.5">
              {inviteOnly ? (
                <Field
                  id="reg-invite"
                  label="Invite Code (Required)"
                  hint="Validated via SHA-256 hash and consumed atomically on sign-up."
                  error={fieldErrors.inviteCode}
                >
                  <Input
                    id="reg-invite"
                    name="inviteCode"
                    type="text"
                    tabular
                    autoComplete="off"
                    placeholder="Enter your invite code"
                    value={inviteCode}
                    onChange={(e) => setInviteCode(e.target.value)}
                    hasError={Boolean(fieldErrors.inviteCode)}
                    aria-describedby={
                      fieldErrors.inviteCode ? "reg-invite-error" : undefined
                    }
                  />
                </Field>
              ) : null}

              <Field
                id="reg-name"
                label="Display Name"
                error={fieldErrors.name}
              >
                <Input
                  id="reg-name"
                  name="name"
                  type="text"
                  autoComplete="name"
                  placeholder="Alex Kowalski"
                  value={regName}
                  onChange={(e) => setRegName(e.target.value)}
                  hasError={Boolean(fieldErrors.name)}
                  aria-describedby={
                    fieldErrors.name ? "reg-name-error" : undefined
                  }
                />
              </Field>

              <Field
                id="reg-email"
                label="Email Address"
                error={fieldErrors.email}
              >
                <Input
                  id="reg-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  placeholder="investor@example.com"
                  value={regEmail}
                  onChange={(e) => setRegEmail(e.target.value)}
                  hasError={Boolean(fieldErrors.email)}
                  aria-describedby={
                    fieldErrors.email ? "reg-email-error" : undefined
                  }
                />
              </Field>

              <Field
                id="reg-pass"
                label="Password (min 12 chars)"
                error={fieldErrors.password}
              >
                <Input
                  id="reg-pass"
                  name="password"
                  type="password"
                  autoComplete="new-password"
                  value={regPassword}
                  onChange={(e) => setRegPassword(e.target.value)}
                  hasError={Boolean(fieldErrors.password)}
                  aria-describedby={
                    fieldErrors.password ? "reg-pass-error" : undefined
                  }
                />
              </Field>

              <Button
                type="submit"
                variant="primary"
                fullWidth
                isLoading={submitting}
              >
                Create Account &amp; Seed Starter Brokers
              </Button>

              <p className="m-0 text-center text-xs text-text-muted">
                Already have an account?{" "}
                <Link
                  href="/login"
                  onClick={(e) => {
                    e.preventDefault();
                    switchMode("login");
                  }}
                  className="font-semibold text-primary underline"
                >
                  Sign In
                </Link>
              </p>
            </form>
          ) : (
            <form onSubmit={handleLogin} noValidate className="grid gap-3.5">
              <Field
                id="login-email"
                label="Email Address"
                error={fieldErrors.email}
              >
                <Input
                  id="login-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  placeholder="investor@example.com"
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  hasError={Boolean(fieldErrors.email)}
                  aria-describedby={
                    fieldErrors.email ? "login-email-error" : undefined
                  }
                />
              </Field>

              <Field
                id="login-pass"
                label="Password"
                error={fieldErrors.password}
              >
                <Input
                  id="login-pass"
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  hasError={Boolean(fieldErrors.password)}
                  aria-describedby={
                    fieldErrors.password ? "login-pass-error" : undefined
                  }
                />
              </Field>

              <Button
                type="submit"
                variant="primary"
                fullWidth
                isLoading={submitting}
              >
                Sign In to Portfolio
              </Button>

              <p className="m-0 text-center text-xs text-text-muted">
                Have an invite code?{" "}
                <Link
                  href="/register"
                  onClick={(e) => {
                    e.preventDefault();
                    switchMode("register");
                  }}
                  className="font-semibold text-primary underline"
                >
                  Register Account
                </Link>
              </p>
            </form>
          )}
        </Card>
      </main>
    </div>
  );
}
