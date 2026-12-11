"use client";

import React, { useState } from "react";
import { Button, Field, Input, Modal } from "@/components/ui";
import type { AdminInviteCreatedDto } from "@/features/admin/contracts";

export interface InviteCodeModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: () => Promise<void> | void;
}

function InviteCodeModalContent({
  onClose,
  onCreated,
}: Omit<InviteCodeModalProps, "open">) {
  const [maxUses, setMaxUses] = useState("1");
  const [expiresInDays, setExpiresInDays] = useState("14");
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdResult, setCreatedResult] =
    useState<AdminInviteCreatedDto | null>(null);
  const [copied, setCopied] = useState(false);

  async function handleGenerate(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);

    try {
      const payload: Record<string, unknown> = {
        maxUses: Number(maxUses) || 1,
      };
      if (expiresInDays.trim() !== "") {
        payload.expiresInDays = Number(expiresInDays);
      }
      if (note.trim() !== "") {
        payload.note = note.trim();
      }

      const res = await fetch("/api/admin/invites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          detail?: string;
        } | null;
        throw new Error(body?.detail ?? `Request failed (${res.status})`);
      }

      const data = (await res.json()) as AdminInviteCreatedDto;
      setCreatedResult(data);
      await onCreated();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to generate invite code"
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCopy() {
    if (!createdResult) return;
    try {
      await navigator.clipboard.writeText(createdResult.plaintextCode);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  if (createdResult) {
    return (
      <div className="space-y-4">
        <div className="rounded-sm border border-primary bg-primary-tint p-3 text-sm font-semibold text-primary">
          Invite issued and recorded in admin_audit_logs. This plaintext code
          will not be shown again.
        </div>

        <Field id="generated-invite-code" label="Plaintext Invite Code">
          <Input
            id="generated-invite-code"
            value={createdResult.plaintextCode}
            readOnly
            tabular
            aria-label="Generated invite code"
          />
        </Field>

        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={handleCopy}>
            {copied ? "Copied!" : "Copy Code"}
          </Button>
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleGenerate} className="space-y-3">
      {error ? (
        <div
          role="alert"
          className="rounded-sm border border-danger bg-danger-bg px-3 py-2 text-sm font-medium text-danger"
        >
          {error}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field id="invite-max-uses" label="Max Uses">
          <Input
            id="invite-max-uses"
            type="number"
            min={1}
            max={100}
            value={maxUses}
            onChange={(e) => setMaxUses(e.target.value)}
            tabular
            required
          />
        </Field>

        <Field
          id="invite-expiry-days"
          label="Expires In (Days)"
          hint="Leave empty for no expiry"
        >
          <Input
            id="invite-expiry-days"
            type="number"
            min={1}
            max={365}
            value={expiresInDays}
            onChange={(e) => setExpiresInDays(e.target.value)}
            tabular
          />
        </Field>
      </div>

      <Field id="invite-note" label="Note (optional)">
        <Input
          id="invite-note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Beta wave 2 — Poland investors"
        />
      </Field>

      <div className="flex flex-wrap justify-end gap-2 pt-2">
        <Button variant="secondary" onClick={onClose} disabled={submitting}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" isLoading={submitting}>
          Issue &amp; Log Audit Entry
        </Button>
      </div>
    </form>
  );
}

export function InviteCodeModal({
  open,
  onClose,
  onCreated,
}: InviteCodeModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Generate Invite Code"
      description="Only the SHA-256 hash is stored in PostgreSQL; copy the plaintext code once."
    >
      {open ? (
        <InviteCodeModalContent onClose={onClose} onCreated={onCreated} />
      ) : null}
    </Modal>
  );
}
