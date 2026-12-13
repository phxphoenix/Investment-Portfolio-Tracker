"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  Input,
  Select,
  SkeletonCard,
  SkeletonLine,
} from "@/components/ui";
import { cn } from "@/components/ui/cn";
import type {
  AdminAuditLogDto,
  AdminAuditLogPageDto,
  AdminDataHealthDto,
  AdminInstrumentDto,
  AdminInviteDto,
  AdminUserDto,
} from "@/features/admin/contracts";
import { InstrumentFormModal } from "@/features/admin/components/InstrumentFormModal";
import { InviteCodeModal } from "@/features/admin/components/InviteCodeModal";

type AdminTab = "data-health" | "instruments" | "users-invites" | "audit-logs";

const TABS: Array<{ id: AdminTab; label: string }> = [
  { id: "data-health", label: "Data Health & Sync" },
  { id: "instruments", label: "Global Dictionary" },
  { id: "users-invites", label: "Users & Invites" },
  { id: "audit-logs", label: "Immutable Audit Log" },
];

function formatUtc(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace("T", " ").slice(0, 19);
}

function statusBadgeVariant(
  status: string
): "ok" | "warn" | "err" | "neutral" {
  switch (status) {
    case "SUCCESS":
    case "ACTIVE":
      return "ok";
    case "PARTIAL":
    case "RUNNING":
    case "EXPIRED":
    case "EXHAUSTED":
      return "warn";
    case "FAILED":
    case "SUSPENDED":
    case "REVOKED":
      return "err";
    default:
      return "neutral";
  }
}

export interface AdminConsoleClientProps {
  currentAdminId: string;
}

export function AdminConsoleClient({
  currentAdminId,
}: AdminConsoleClientProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>("data-health");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Data states
  const [health, setHealth] = useState<AdminDataHealthDto | null>(null);
  const [instruments, setInstruments] = useState<AdminInstrumentDto[]>([]);
  const [instrumentSearch, setInstrumentSearch] = useState("");
  const [includeInactive, setIncludeInactive] = useState(false);

  const [users, setUsers] = useState<AdminUserDto[]>([]);
  const [invites, setInvites] = useState<AdminInviteDto[]>([]);

  const [auditLogs, setAuditLogs] = useState<AdminAuditLogDto[]>([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditHasMore, setAuditHasMore] = useState(false);
  const [auditOffset, setAuditOffset] = useState(0);

  // Action states
  const [syncing, setSyncing] = useState(false);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [busyInviteId, setBusyInviteId] = useState<string | null>(null);

  // Modals
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [instrumentModalOpen, setInstrumentModalOpen] = useState(false);
  const [editingInstrument, setEditingInstrument] =
    useState<AdminInstrumentDto | null>(null);

  const fetchJson = useCallback(async <T,>(url: string): Promise<T> => {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as {
        detail?: string;
      } | null;
      throw new Error(body?.detail ?? `Request failed (${res.status})`);
    }
    return (await res.json()) as T;
  }, []);

  const loadDataHealth = useCallback(async () => {
    const data = await fetchJson<AdminDataHealthDto>("/api/admin/data-health");
    setHealth(data);
  }, [fetchJson]);

  const loadInstruments = useCallback(async () => {
    const params = new URLSearchParams();
    if (instrumentSearch.trim()) params.set("q", instrumentSearch.trim());
    if (includeInactive) params.set("includeInactive", "true");
    const qs = params.toString();
    const data = await fetchJson<{ items: AdminInstrumentDto[] }>(
      `/api/admin/instruments${qs ? `?${qs}` : ""}`
    );
    setInstruments(data.items);
  }, [fetchJson, instrumentSearch, includeInactive]);

  const loadUsersAndInvites = useCallback(async () => {
    const [usersRes, invitesRes] = await Promise.all([
      fetchJson<{ items: AdminUserDto[] }>("/api/admin/users"),
      fetchJson<{ items: AdminInviteDto[] }>("/api/admin/invites"),
    ]);
    setUsers(usersRes.items);
    setInvites(invitesRes.items);
  }, [fetchJson]);

  const loadAuditLogs = useCallback(
    async (offset = 0, append = false) => {
      const data = await fetchJson<AdminAuditLogPageDto>(
        `/api/admin/audit-logs?limit=30&offset=${offset}`
      );
      setAuditLogs((prev) => (append ? [...prev, ...data.items] : data.items));
      setAuditTotal(data.total);
      setAuditHasMore(data.hasMore);
      setAuditOffset(offset + data.items.length);
    },
    [fetchJson]
  );

  const loadActiveTab = useCallback(async () => {
    try {
      if (activeTab === "data-health") {
        await loadDataHealth();
      } else if (activeTab === "instruments") {
        await loadInstruments();
      } else if (activeTab === "users-invites") {
        await loadUsersAndInvites();
      } else if (activeTab === "audit-logs") {
        await loadAuditLogs(0, false);
      }
      setError(null);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load admin console data"
      );
    } finally {
      setLoading(false);
    }
  }, [
    activeTab,
    loadDataHealth,
    loadInstruments,
    loadUsersAndInvites,
    loadAuditLogs,
  ]);

  useEffect(() => {
    let cancelled = false;
    async function run() {
      try {
        if (activeTab === "data-health") {
          await loadDataHealth();
        } else if (activeTab === "instruments") {
          await loadInstruments();
        } else if (activeTab === "users-invites") {
          await loadUsersAndInvites();
        } else if (activeTab === "audit-logs") {
          await loadAuditLogs(0, false);
        }
        if (!cancelled) {
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : "Failed to load admin console data"
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }
    void run();
    return () => {
      cancelled = true;
    };
  }, [
    activeTab,
    loadDataHealth,
    loadInstruments,
    loadUsersAndInvites,
    loadAuditLogs,
  ]);

  function handleTabChange(nextTab: AdminTab) {
    if (nextTab === activeTab) return;
    setLoading(true);
    setError(null);
    setActiveTab(nextTab);
  }

  async function handleTriggerSync() {
    setSyncing(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/admin/data-health/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobType: "FULL" }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          detail?: string;
        } | null;
        throw new Error(body?.detail ?? `Sync failed (${res.status})`);
      }
      const data = (await res.json()) as {
        summary: {
          status: string;
          fetchedQuotesCount: number;
          failedQuotesCount: number;
        };
      };
      setNotice(
        `Manual market sync completed (${data.summary.status}): ${data.summary.fetchedQuotesCount} quotes updated, ${data.summary.failedQuotesCount} failed.`
      );
      await loadDataHealth();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to trigger market sync"
      );
    } finally {
      setSyncing(false);
    }
  }

  async function handleUpdateUser(
    targetUser: AdminUserDto,
    patch: { status?: "ACTIVE" | "SUSPENDED"; tier?: "FREE" | "PRO" }
  ) {
    setBusyUserId(targetUser.id);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/users/${targetUser.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          detail?: string;
        } | null;
        throw new Error(body?.detail ?? `Update failed (${res.status})`);
      }
      setNotice(`Updated governance settings for ${targetUser.email}.`);
      await loadUsersAndInvites();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update user");
    } finally {
      setBusyUserId(null);
    }
  }

  async function handleRevokeInvite(invite: AdminInviteDto) {
    setBusyInviteId(invite.id);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/invites/${invite.id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          detail?: string;
        } | null;
        throw new Error(body?.detail ?? `Revoke failed (${res.status})`);
      }
      setNotice(`Revoked invite ${invite.codePrefix}… and logged audit entry.`);
      await loadUsersAndInvites();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke invite");
    } finally {
      setBusyInviteId(null);
    }
  }

  return (
    <div className="space-y-4">
      {/* Page Header */}
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="m-0 mb-0.5 text-xs font-bold tracking-[0.05em] text-text-muted uppercase">
            Privacy-by-Design Governance · Zero Tenant Portfolio Access (AC-16)
          </p>
          <h1 className="m-0 text-2xl font-bold tracking-[-0.025em] text-text">
            Admin Console
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            onClick={handleTriggerSync}
            isLoading={syncing}
          >
            Trigger Market Sync
          </Button>
          <Button variant="primary" onClick={() => setInviteModalOpen(true)}>
            + Generate Invite Code
          </Button>
        </div>
      </header>

      {/* Explicit Privacy-by-Design Boundary Banner */}
      <div
        role="note"
        className="rounded-sm border border-primary bg-primary-tint px-4 py-3 text-[0.8125rem] font-semibold text-primary"
      >
        Privacy-by-Design Boundary Active: Administrator role has ZERO access to
        user holdings, transactions, accounts, or monetary values (enforced by
        PostgreSQL FORCE ROW LEVEL SECURITY).
      </div>

      {notice ? (
        <div
          role="status"
          aria-live="polite"
          className="rounded-sm border border-success bg-success-bg px-4 py-2.5 text-sm font-medium text-success"
        >
          {notice}
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-danger bg-danger-bg px-4 py-3 text-sm text-danger"
        >
          <span>{error}</span>
          <Button variant="secondary" size="sm" onClick={() => void loadActiveTab()}>
            Retry
          </Button>
        </div>
      ) : null}

      {/* Accessible Tab Navigation */}
      <div
        role="tablist"
        aria-label="Admin governance sections"
        className="flex flex-wrap gap-1 border-b border-border-subtle pb-2"
      >
        {TABS.map((tab) => {
          const isSelected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={`admin-tab-${tab.id}`}
              aria-selected={isSelected}
              aria-controls={`admin-panel-${tab.id}`}
              onClick={() => handleTabChange(tab.id)}
              className={cn(
                "min-h-11 rounded-sm border px-3.5 py-2 text-sm font-semibold transition-colors cursor-pointer",
                isSelected
                  ? "border-primary bg-primary-tint text-primary"
                  : "border-transparent bg-transparent text-text-muted hover:bg-surface-muted hover:text-text"
              )}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Loading Matched-Shape Skeleton */}
      {loading ? (
        <div aria-busy="true" aria-live="polite" className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <SkeletonCard />
            <SkeletonCard />
            <SkeletonCard />
          </div>
          <Card>
            <div className="space-y-2.5">
              <SkeletonLine className="h-5 w-1/3" />
              <SkeletonLine className="h-10 w-full" />
              <SkeletonLine className="h-10 w-full" />
              <SkeletonLine className="h-10 w-full" />
            </div>
          </Card>
        </div>
      ) : null}

      {/* TAB 1: Data Health & Manual Sync */}
      {!loading && activeTab === "data-health" ? (
        <div
          id="admin-panel-data-health"
          role="tabpanel"
          aria-labelledby="admin-tab-data-health"
          className="space-y-4"
        >
          {health ? (
            <>
              <section
                aria-label="Market sync health metrics"
                className="grid grid-cols-1 gap-3 sm:grid-cols-3"
              >
                <Card className="p-4">
                  <p className="m-0 text-xs font-bold tracking-[0.05em] text-text-muted uppercase">
                    Active Distinct Tickers
                  </p>
                  <p className="ui-tabular mt-1 mb-1 text-[1.375rem] font-bold text-text">
                    {health.activeDistinctTickers}
                  </p>
                  <p className="m-0 text-xs text-text-muted">
                    Deduplicated across all users ({health.totalCatalogInstruments}{" "}
                    in catalog)
                  </p>
                </Card>

                <Card className="p-4">
                  <p className="m-0 text-xs font-bold tracking-[0.05em] text-text-muted uppercase">
                    Stale Quotes (&gt; 24h)
                  </p>
                  <p className="ui-tabular mt-1 mb-1 text-[1.375rem] font-bold text-text">
                    {health.staleQuotesCount}
                  </p>
                  <Badge
                    variant={health.staleQuotesCount > 0 ? "warn" : "ok"}
                  >
                    {health.staleQuotesCount > 0
                      ? "Fallback Active"
                      : "All Active Quotes Fresh"}
                  </Badge>
                </Card>

                <Card className="p-4">
                  <p className="m-0 text-xs font-bold tracking-[0.05em] text-text-muted uppercase">
                    Latest NBP FX Rate
                  </p>
                  <p className="ui-tabular mt-1 mb-1 text-[1.125rem] font-bold text-text">
                    {formatUtc(health.latestFxAsOf)}
                  </p>
                  <Badge variant={health.latestFxAsOf ? "ok" : "warn"}>
                    {health.latestFxAsOf ? "CACHED" : "NOT SYNCED"}
                  </Badge>
                </Card>
              </section>

              <Card>
                <CardHeader>
                  <CardTitle>Provider Status Summary</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="w-full overflow-x-auto rounded-sm border border-border-subtle">
                    <table className="w-full border-collapse text-left text-[0.8125rem]">
                      <thead>
                        <tr className="border-b border-border bg-surface-muted text-[0.6875rem] font-bold tracking-[0.05em] text-text-muted uppercase">
                          <th scope="col" className="px-3 py-2">Job Type</th>
                          <th scope="col" className="px-3 py-2">Provider(s)</th>
                          <th scope="col" className="px-3 py-2">Status</th>
                          <th scope="col" className="px-3 py-2">Fetched</th>
                          <th scope="col" className="px-3 py-2">Failed</th>
                          <th scope="col" className="px-3 py-2">Last Run (UTC)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {health.providers.map((p) => (
                          <tr
                            key={p.jobType}
                            className="border-b border-border-subtle last:border-b-0"
                          >
                            <td className="ui-tabular px-3 py-2 font-semibold">
                              {p.jobType}
                            </td>
                            <td className="px-3 py-2 text-text-muted">
                              {p.provider}
                            </td>
                            <td className="px-3 py-2">
                              <Badge variant={statusBadgeVariant(p.lastStatus)}>
                                {p.lastStatus}
                              </Badge>
                            </td>
                            <td className="ui-tabular px-3 py-2">
                              {p.fetchedCount}
                            </td>
                            <td className="ui-tabular px-3 py-2">
                              {p.failedCount}
                            </td>
                            <td className="ui-tabular px-3 py-2 text-text-muted">
                              {formatUtc(p.lastRunAt)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Recent Market Sync Jobs</CardTitle>
                </CardHeader>
                <CardContent>
                  {health.recentJobs.length === 0 ? (
                    <EmptyState
                      title="No Sync Jobs Recorded Yet"
                      description="Trigger an initial centralized market sync to populate quotes and NBP FX rates."
                      action={
                        <Button
                          variant="primary"
                          onClick={handleTriggerSync}
                          isLoading={syncing}
                        >
                          Trigger Market Sync
                        </Button>
                      }
                    />
                  ) : (
                    <div className="w-full overflow-x-auto rounded-sm border border-border-subtle">
                      <table className="w-full border-collapse text-left text-[0.8125rem]">
                        <thead>
                          <tr className="border-b border-border bg-surface-muted text-[0.6875rem] font-bold tracking-[0.05em] text-text-muted uppercase">
                            <th scope="col" className="px-3 py-2">Started (UTC)</th>
                            <th scope="col" className="px-3 py-2">Type</th>
                            <th scope="col" className="px-3 py-2">Triggered By</th>
                            <th scope="col" className="px-3 py-2">Status</th>
                            <th scope="col" className="px-3 py-2">Fetched / Failed</th>
                            <th scope="col" className="px-3 py-2">Summary</th>
                          </tr>
                        </thead>
                        <tbody>
                          {health.recentJobs.map((job) => (
                            <tr
                              key={job.id}
                              className="border-b border-border-subtle last:border-b-0"
                            >
                              <td className="ui-tabular px-3 py-2">
                                {formatUtc(job.startedAt)}
                              </td>
                              <td className="ui-tabular px-3 py-2 font-semibold">
                                {job.jobType}
                              </td>
                              <td className="px-3 py-2">{job.triggeredBy}</td>
                              <td className="px-3 py-2">
                                <Badge variant={statusBadgeVariant(job.status)}>
                                  {job.status}
                                </Badge>
                              </td>
                              <td className="ui-tabular px-3 py-2">
                                {job.fetchedCount} / {job.failedCount}
                              </td>
                              <td className="px-3 py-2 text-text-muted">
                                {job.errorSummary ?? "OK"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </CardContent>
              </Card>
            </>
          ) : null}
        </div>
      ) : null}

      {/* TAB 2: Global Instrument Dictionary */}
      {!loading && activeTab === "instruments" ? (
        <div
          id="admin-panel-instruments"
          role="tabpanel"
          aria-labelledby="admin-tab-instruments"
          className="space-y-4"
        >
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Global Instrument Dictionary</CardTitle>
                <p className="m-0 mt-0.5 text-sm text-text-muted">
                  Manage canonical tickers, ISINs, MICs, asset classes, and
                  delisted status.
                </p>
              </div>
              <Button
                variant="primary"
                onClick={() => {
                  setEditingInstrument(null);
                  setInstrumentModalOpen(true);
                }}
              >
                + Add Instrument
              </Button>
            </CardHeader>

            <CardContent className="space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                <div className="min-w-[14rem] flex-1">
                  <Input
                    aria-label="Search global instruments"
                    placeholder="Search ticker, name, or ISIN..."
                    value={instrumentSearch}
                    onChange={(e) => setInstrumentSearch(e.target.value)}
                  />
                </div>
                <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium text-text">
                  <input
                    type="checkbox"
                    checked={includeInactive}
                    onChange={(e) => setIncludeInactive(e.target.checked)}
                    className="h-4 w-4 rounded-sm border border-border accent-primary"
                  />
                  Show delisted
                </label>
              </div>

              {instruments.length === 0 ? (
                <EmptyState
                  title="No Matching Instruments"
                  description="Adjust your search filter or add a new instrument to the global catalog."
                  action={
                    <Button
                      variant="primary"
                      onClick={() => {
                        setEditingInstrument(null);
                        setInstrumentModalOpen(true);
                      }}
                    >
                      + Add Instrument
                    </Button>
                  }
                />
              ) : (
                <div className="w-full overflow-x-auto rounded-sm border border-border-subtle">
                  <table className="w-full border-collapse text-left text-[0.8125rem]">
                    <thead>
                      <tr className="border-b border-border bg-surface-muted text-[0.6875rem] font-bold tracking-[0.05em] text-text-muted uppercase">
                        <th scope="col" className="px-3 py-2">Ticker</th>
                        <th scope="col" className="px-3 py-2">MIC</th>
                        <th scope="col" className="px-3 py-2">Name</th>
                        <th scope="col" className="px-3 py-2">ISIN</th>
                        <th scope="col" className="px-3 py-2">Class</th>
                        <th scope="col" className="px-3 py-2">Exposure</th>
                        <th scope="col" className="px-3 py-2">CCY</th>
                        <th scope="col" className="px-3 py-2">Status</th>
                        <th scope="col" className="px-3 py-2">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {instruments.map((inst) => (
                        <tr
                          key={inst.id}
                          className="border-b border-border-subtle last:border-b-0"
                        >
                          <td className="ui-tabular px-3 py-2 font-semibold">
                            {inst.ticker}
                          </td>
                          <td className="ui-tabular px-3 py-2">{inst.mic}</td>
                          <td className="px-3 py-2">{inst.name}</td>
                          <td className="ui-tabular px-3 py-2 text-text-muted">
                            {inst.isin ?? "—"}
                          </td>
                          <td className="px-3 py-2">{inst.assetClass}</td>
                          <td className="px-3 py-2 text-text-muted">
                            {inst.exposureRegion}
                          </td>
                          <td className="ui-tabular px-3 py-2">
                            {inst.currency}
                          </td>
                          <td className="px-3 py-2">
                            <Badge variant={inst.isActive ? "ok" : "warn"}>
                              {inst.isActive ? "ACTIVE" : "DELISTED"}
                            </Badge>
                          </td>
                          <td className="px-3 py-2">
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => {
                                setEditingInstrument(inst);
                                setInstrumentModalOpen(true);
                              }}
                            >
                              Edit
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      ) : null}

      {/* TAB 3: Users & Invites */}
      {!loading && activeTab === "users-invites" ? (
        <div
          id="admin-panel-users-invites"
          role="tabpanel"
          aria-labelledby="admin-tab-users-invites"
          className="space-y-4"
        >
          <Card>
            <CardHeader>
              <CardTitle>
                User Access Directory (Metadata Only — Zero Portfolio Columns)
              </CardTitle>
            </CardHeader>
            <CardContent>
              {users.length === 0 ? (
                <EmptyState
                  title="No Users Found"
                  description="Issue an invite code to onboard investors."
                  action={
                    <Button
                      variant="primary"
                      onClick={() => setInviteModalOpen(true)}
                    >
                      + Generate Invite Code
                    </Button>
                  }
                />
              ) : (
                <div className="w-full overflow-x-auto rounded-sm border border-border-subtle">
                  <table className="w-full border-collapse text-left text-[0.8125rem]">
                    <thead>
                      <tr className="border-b border-border bg-surface-muted text-[0.6875rem] font-bold tracking-[0.05em] text-text-muted uppercase">
                        <th scope="col" className="px-3 py-2">Email</th>
                        <th scope="col" className="px-3 py-2">Role</th>
                        <th scope="col" className="px-3 py-2">Plan Tier</th>
                        <th scope="col" className="px-3 py-2">Status</th>
                        <th scope="col" className="px-3 py-2">Created (UTC)</th>
                        <th scope="col" className="px-3 py-2">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {users.map((u) => {
                        const isSelf = u.id === currentAdminId;
                        const isBusy = busyUserId === u.id;
                        return (
                          <tr
                            key={u.id}
                            className="border-b border-border-subtle last:border-b-0"
                          >
                            <td className="px-3 py-2 font-medium">{u.email}</td>
                            <td className="ui-tabular px-3 py-2">{u.role}</td>
                            <td className="px-3 py-2">
                              <Select
                                aria-label={`Plan tier for ${u.email}`}
                                value={u.tier}
                                disabled={isBusy}
                                onChange={(e) =>
                                  void handleUpdateUser(u, {
                                    tier: e.target.value as "FREE" | "PRO",
                                  })
                                }
                                className="min-w-[6.5rem]"
                              >
                                <option value="FREE">FREE</option>
                                <option value="PRO">PRO</option>
                              </Select>
                            </td>
                            <td className="px-3 py-2">
                              <Badge variant={statusBadgeVariant(u.status)}>
                                {u.status}
                              </Badge>
                            </td>
                            <td className="ui-tabular px-3 py-2 text-text-muted">
                              {formatUtc(u.createdAt)}
                            </td>
                            <td className="px-3 py-2">
                              {isSelf ? (
                                <span className="text-xs font-semibold text-text-muted">
                                  Current Admin
                                </span>
                              ) : (
                                <Button
                                  variant={
                                    u.status === "ACTIVE" ? "danger" : "secondary"
                                  }
                                  size="sm"
                                  isLoading={isBusy}
                                  onClick={() =>
                                    void handleUpdateUser(u, {
                                      status:
                                        u.status === "ACTIVE"
                                          ? "SUSPENDED"
                                          : "ACTIVE",
                                    })
                                  }
                                >
                                  {u.status === "ACTIVE"
                                    ? "Suspend"
                                    : "Activate"}
                                </Button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Invite Codes (SHA-256 Hashed)</CardTitle>
              <Button
                variant="primary"
                size="sm"
                onClick={() => setInviteModalOpen(true)}
              >
                + Generate Invite Code
              </Button>
            </CardHeader>
            <CardContent>
              {invites.length === 0 ? (
                <EmptyState
                  title="No Invite Codes Issued Yet"
                  description="Generate single-use or batch invite codes for controlled onboarding."
                  action={
                    <Button
                      variant="primary"
                      onClick={() => setInviteModalOpen(true)}
                    >
                      + Generate Invite Code
                    </Button>
                  }
                />
              ) : (
                <div className="w-full overflow-x-auto rounded-sm border border-border-subtle">
                  <table className="w-full border-collapse text-left text-[0.8125rem]">
                    <thead>
                      <tr className="border-b border-border bg-surface-muted text-[0.6875rem] font-bold tracking-[0.05em] text-text-muted uppercase">
                        <th scope="col" className="px-3 py-2">Prefix</th>
                        <th scope="col" className="px-3 py-2">Uses</th>
                        <th scope="col" className="px-3 py-2">Status</th>
                        <th scope="col" className="px-3 py-2">Expires (UTC)</th>
                        <th scope="col" className="px-3 py-2">Note</th>
                        <th scope="col" className="px-3 py-2">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {invites.map((inv) => (
                        <tr
                          key={inv.id}
                          className="border-b border-border-subtle last:border-b-0"
                        >
                          <td className="ui-tabular px-3 py-2 font-semibold">
                            {inv.codePrefix}…
                          </td>
                          <td className="ui-tabular px-3 py-2">
                            {inv.usedCount} / {inv.maxUses}
                          </td>
                          <td className="px-3 py-2">
                            <Badge variant={statusBadgeVariant(inv.status)}>
                              {inv.status}
                            </Badge>
                          </td>
                          <td className="ui-tabular px-3 py-2 text-text-muted">
                            {formatUtc(inv.expiresAt)}
                          </td>
                          <td className="px-3 py-2 text-text-muted">
                            {inv.note ?? "—"}
                          </td>
                          <td className="px-3 py-2">
                            {inv.status === "ACTIVE" ? (
                              <Button
                                variant="danger"
                                size="sm"
                                isLoading={busyInviteId === inv.id}
                                onClick={() => void handleRevokeInvite(inv)}
                              >
                                Revoke
                              </Button>
                            ) : (
                              <span className="text-xs text-text-muted">—</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      ) : null}

      {/* TAB 4: Immutable Audit Log */}
      {!loading && activeTab === "audit-logs" ? (
        <div
          id="admin-panel-audit-logs"
          role="tabpanel"
          aria-labelledby="admin-tab-audit-logs"
        >
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Immutable Admin Audit Logs (Append-Only)</CardTitle>
                <p className="m-0 mt-0.5 text-sm text-text-muted">
                  Total recorded entries:{" "}
                  <span className="ui-tabular font-semibold text-text">
                    {auditTotal}
                  </span>
                </p>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {auditLogs.length === 0 ? (
                <EmptyState
                  title="No Audit Entries Yet"
                  description="Every administrative mutation automatically records an append-only entry here."
                />
              ) : (
                <>
                  <div className="w-full overflow-x-auto rounded-sm border border-border-subtle">
                    <table className="w-full border-collapse text-left text-[0.8125rem]">
                      <thead>
                        <tr className="border-b border-border bg-surface-muted text-[0.6875rem] font-bold tracking-[0.05em] text-text-muted uppercase">
                          <th scope="col" className="px-3 py-2">Timestamp (UTC)</th>
                          <th scope="col" className="px-3 py-2">Admin</th>
                          <th scope="col" className="px-3 py-2">Action</th>
                          <th scope="col" className="px-3 py-2">Target</th>
                          <th scope="col" className="px-3 py-2">Metadata</th>
                        </tr>
                      </thead>
                      <tbody>
                        {auditLogs.map((entry) => (
                          <tr
                            key={entry.id}
                            className="border-b border-border-subtle last:border-b-0"
                          >
                            <td className="ui-tabular px-3 py-2">
                              {formatUtc(entry.createdAt)}
                            </td>
                            <td className="px-3 py-2">
                              {entry.adminEmail ?? entry.adminUserId}
                            </td>
                            <td className="ui-tabular px-3 py-2 font-semibold">
                              {entry.action}
                            </td>
                            <td className="ui-tabular px-3 py-2 text-text-muted">
                              {entry.targetType}:{entry.targetId.slice(0, 8)}
                            </td>
                            <td className="ui-tabular max-w-[20rem] truncate px-3 py-2 text-xs text-text-muted">
                              {JSON.stringify(entry.metadata)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {auditHasMore ? (
                    <div className="flex justify-center">
                      <Button
                        variant="secondary"
                        onClick={() => void loadAuditLogs(auditOffset, true)}
                      >
                        Load More Entries
                      </Button>
                    </div>
                  ) : null}
                </>
              )}
            </CardContent>
          </Card>
        </div>
      ) : null}

      {/* Modals */}
      <InviteCodeModal
        open={inviteModalOpen}
        onClose={() => setInviteModalOpen(false)}
        onCreated={async () => {
          if (activeTab === "users-invites") {
            await loadUsersAndInvites();
          } else if (activeTab === "audit-logs") {
            await loadAuditLogs(0, false);
          }
        }}
      />

      <InstrumentFormModal
        open={instrumentModalOpen}
        onClose={() => setInstrumentModalOpen(false)}
        instrument={editingInstrument}
        onSaved={async () => {
          setNotice(
            editingInstrument
              ? `Updated ${editingInstrument.ticker} and recorded audit entry.`
              : "Created global instrument and recorded audit entry."
          );
          await loadInstruments();
        }}
      />
    </div>
  );
}
