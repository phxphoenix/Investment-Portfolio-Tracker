"use client";

import { AlertCircle, CheckCircle2, Lock, ShieldCheck } from "lucide-react";
import React, { useCallback, useEffect, useState } from "react";
import { usePrivacyMode } from "@/components/shell/PrivacyModeContext";
import {
  Badge,
  Button,
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Field,
  Input,
  Modal,
  Select,
  SkeletonCard,
} from "@/components/ui";
import type { ProblemDetails } from "@/lib/contracts/common";

export interface SecuritySessionItem {
  id: string;
  expiresAt: string;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
  isCurrent: boolean;
}

export interface SecuritySettingsViewProps {
  initialBaseCurrency: string;
  userEmail: string;
  userRole: "USER" | "ADMIN";
}

export function SecuritySettingsView({
  initialBaseCurrency,
  userEmail,
  userRole,
}: SecuritySettingsViewProps) {
  const { isPrivacyMode, setPrivacyMode } = usePrivacyMode();
  const [baseCurrency, setBaseCurrency] = useState(initialBaseCurrency);
  const [savingPref, setSavingPref] = useState(false);
  const [prefMessage, setPrefMessage] = useState<string | null>(null);

  const [sessions, setSessions] = useState<SecuritySessionItem[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(true);
  const [revokingOthers, setRevokingOthers] = useState(false);

  // Password modal state
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [updatingPassword, setUpdatingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSuccess, setPasswordSuccess] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/auth/sessions")
      .then(async (res) => {
        if (!res.ok || cancelled) return;
        const json = (await res.json()) as { data?: SecuritySessionItem[] };
        if (!cancelled) {
          setSessions(json.data ?? []);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingSessions(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const refreshSessions = useCallback(async () => {
    setLoadingSessions(true);
    try {
      const res = await fetch("/api/auth/sessions");
      if (res.ok) {
        const json = (await res.json()) as { data?: SecuritySessionItem[] };
        setSessions(json.data ?? []);
      }
    } finally {
      setLoadingSessions(false);
    }
  }, []);

  async function handleCurrencyChange(nextCurrency: string) {
    setBaseCurrency(nextCurrency);
    setSavingPref(true);
    setPrefMessage(null);
    try {
      const res = await fetch("/api/auth/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ baseCurrency: nextCurrency }),
      });
      if (res.ok) {
        setPrefMessage(`Saved default base currency (${nextCurrency}).`);
      }
    } finally {
      setSavingPref(false);
    }
  }

  async function handleRevokeOtherDevices() {
    setRevokingOthers(true);
    try {
      const res = await fetch("/api/auth/sessions", { method: "DELETE" });
      if (res.ok) {
        await refreshSessions();
      }
    } finally {
      setRevokingOthers(false);
    }
  }

  async function handleChangePassword(event: React.FormEvent) {
    event.preventDefault();
    if (updatingPassword) return;
    setPasswordError(null);
    setPasswordSuccess(null);

    if (newPassword.length < 12) {
      setPasswordError("New password must be at least 12 characters.");
      return;
    }

    setUpdatingPassword(true);
    try {
      const res = await fetch("/api/auth/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }),
      });

      if (!res.ok) {
        const problem = (await res.json().catch(() => null)) as ProblemDetails | null;
        setPasswordError(
          problem?.detail ?? "Could not update password. Verify current password."
        );
        return;
      }

      setCurrentPassword("");
      setNewPassword("");
      setPasswordModalOpen(false);
      setPasswordSuccess("Password updated and hashed securely with bcrypt.");
    } finally {
      setUpdatingPassword(false);
    }
  }

  return (
    <div className="grid gap-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="ui-eyebrow mb-0.5">Account Governance &amp; Privacy</p>
          <h1 className="ui-page-title m-0 text-text">
            Security &amp; Preferences
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="ok">{userRole}</Badge>
          <span className="text-sm text-text-muted">{userEmail}</span>
        </div>
      </header>

      {passwordSuccess ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-sm border border-success bg-success-bg p-3 text-sm font-semibold text-success"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={1.75} />
          <span>{passwordSuccess}</span>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Display &amp; Currency Preferences</CardTitle>
              <CardDescription>
                Configure your portfolio valuation currency and Privacy Mode.
              </CardDescription>
            </div>
          </CardHeader>

          <div className="grid gap-4">
            <Field
              id="sec-currency"
              label="Default Base Currency"
              hint={prefMessage ?? "NBP official FX reference currency."}
            >
              <Select
                id="sec-currency"
                value={baseCurrency}
                disabled={savingPref}
                onChange={(e) => void handleCurrencyChange(e.target.value)}
              >
                <option value="PLN">PLN — Polish Zloty (NBP Official FX)</option>
                <option value="EUR">EUR — Euro</option>
                <option value="USD">USD — US Dollar</option>
                <option value="GBP">GBP — British Pound</option>
              </Select>
            </Field>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-border-subtle bg-surface-muted p-3">
              <div>
                <strong className="block text-sm font-semibold text-text">
                  Privacy Mode (DOM Masking ***)
                </strong>
                <span className="text-xs text-text-muted">
                  Replaces monetary amounts with *** across Dashboard, Holdings,
                  and Ledger.
                </span>
              </div>
              <Button
                variant={isPrivacyMode ? "primary" : "secondary"}
                size="sm"
                aria-pressed={isPrivacyMode}
                onClick={() => setPrivacyMode(!isPrivacyMode)}
              >
                {isPrivacyMode ? "Masked (***)" : "Visible"}
              </Button>
            </div>
          </div>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>Password &amp; Session Controls</CardTitle>
              <CardDescription>
                HttpOnly SameSite=Lax sessions with bcrypt (cost 12) password
                storage.
              </CardDescription>
            </div>
            <ShieldCheck
              className="h-5 w-5 text-primary"
              strokeWidth={1.75}
              aria-hidden="true"
            />
          </CardHeader>

          <div className="mb-4 flex flex-wrap gap-2">
            <Button
              variant="primary"
              onClick={() => {
                setPasswordError(null);
                setPasswordModalOpen(true);
              }}
            >
              Change Password
            </Button>
            <Button
              variant="secondary"
              isLoading={revokingOthers}
              onClick={() => void handleRevokeOtherDevices()}
            >
              Sign Out Other Devices
            </Button>
          </div>

          {loadingSessions ? (
            <div aria-busy="true" aria-live="polite" className="grid gap-2">
              <SkeletonCard className="h-16" />
              <SkeletonCard className="h-16" />
            </div>
          ) : sessions.length === 0 ? (
            <EmptyState
              icon={<Lock className="h-7 w-7" strokeWidth={1.75} />}
              title="No Active Sessions Found"
              description="Your session list is currently empty."
            />
          ) : (
            <ul className="m-0 grid list-none gap-2 p-0">
              {sessions.map((s) => (
                <li
                  key={s.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-border-subtle bg-surface-muted p-3 text-sm"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 font-semibold text-text">
                      <span>
                        {s.isCurrent ? "Current Session" : "Active Session"}
                      </span>
                      {s.isCurrent ? <Badge variant="ok">Current</Badge> : null}
                    </div>
                    <div className="ui-tabular truncate text-xs text-text-muted">
                      Expires {s.expiresAt.slice(0, 16).replace("T", " ")} UTC
                      {s.ipAddress ? ` · ${s.ipAddress}` : ""}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Modal
        open={passwordModalOpen}
        onClose={() => setPasswordModalOpen(false)}
        title="Update Account Password"
        description="Passwords are hashed with bcrypt (cost 12) and never logged."
      >
        <form onSubmit={handleChangePassword} className="grid gap-3.5">
          {passwordError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-sm border border-danger bg-danger-bg p-3 text-sm text-danger"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{passwordError}</span>
            </div>
          ) : null}

          <Field id="cur-pass" label="Current Password">
            <Input
              id="cur-pass"
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
            />
          </Field>

          <Field id="new-pass" label="New Password (min 12 chars)">
            <Input
              id="new-pass"
              type="password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
          </Field>

          <div className="flex flex-wrap gap-2 pt-1">
            <Button
              type="submit"
              variant="primary"
              isLoading={updatingPassword}
            >
              Save Password
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setPasswordModalOpen(false)}
            >
              Cancel
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
