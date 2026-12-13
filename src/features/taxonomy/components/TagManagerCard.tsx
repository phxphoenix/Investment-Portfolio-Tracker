"use client";

import React, { useState } from "react";
import { Button, Card, CardContent, CardHeader, CardTitle, Input } from "@/components/ui";
import {
  TAG_COLOR_TOKENS,
  type TagDto,
} from "@/features/taxonomy/contracts";
import { getTagDotClass, TagChip } from "@/features/taxonomy/components/TagChip";
import type { TagColorToken } from "@/lib/contracts/common";

export interface TagManagerCardProps {
  tags: TagDto[];
  activeTagId: string | null;
  onSelectTagFilter: (tagId: string | null) => void;
  onTagsChanged: () => Promise<void> | void;
}

export function TagManagerCard({
  tags,
  activeTagId,
  onSelectTagFilter,
  onTagsChanged,
}: TagManagerCardProps) {
  const [isCreating, setIsCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newColor, setNewColor] = useState<TagColorToken>("viz-1");
  const [submitting, setSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleCreateTag(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    const trimmed = newName.trim().replace(/^#+/, "");
    if (!trimmed) {
      setErrorMsg("Enter a tag name before saving.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/tags", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed, colorToken: newColor }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setErrorMsg(
          json?.detail ?? "Could not create custom tag. Please try again."
        );
        return;
      }
      setNewName("");
      setIsCreating(false);
      await onTagsChanged();
    } catch {
      setErrorMsg("Network error while creating tag.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDeleteTag(tag: TagDto) {
    setErrorMsg(null);
    setDeletingId(tag.id);
    try {
      const res = await fetch(`/api/tags/${tag.id}`, {
        method: "DELETE",
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setErrorMsg(json?.detail ?? "Could not delete custom tag.");
        return;
      }
      if (activeTagId === tag.id) {
        onSelectTagFilter(null);
      }
      await onTagsChanged();
    } catch {
      setErrorMsg("Network error while deleting tag.");
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <Card className="mb-4">
      <CardHeader className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <CardTitle className="text-base">
            Your Custom Tags (Private to Your Tenant)
          </CardTitle>
          <p className="mt-0.5 text-xs text-text-muted">
            Click a tag to filter the dictionary, or create semantic color-coded
            tags isolated by PostgreSQL RLS.
          </p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            setIsCreating((prev) => !prev);
            setErrorMsg(null);
          }}
        >
          {isCreating ? "Cancel" : "+ New Tag"}
        </Button>
      </CardHeader>

      <CardContent className="space-y-3">
        {errorMsg ? (
          <div
            role="alert"
            className="rounded-md border border-danger bg-danger-bg px-3 py-2 text-sm text-danger"
          >
            {errorMsg}
          </div>
        ) : null}

        {isCreating ? (
          <form
            onSubmit={handleCreateTag}
            className="flex flex-wrap items-end gap-3 rounded-sm border border-border-subtle bg-bg p-3"
          >
            <div className="min-w-[12rem] flex-1">
              <label
                htmlFor="new-tag-name"
                className="mb-1 block text-xs font-semibold text-text-muted"
              >
                Tag Name
              </label>
              <Input
                id="new-tag-name"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. retirement, core, dividend"
                maxLength={40}
                autoComplete="off"
              />
            </div>

            <div>
              <span className="mb-1 block text-xs font-semibold text-text-muted">
                Semantic Color
              </span>
              <div
                role="radiogroup"
                aria-label="Tag semantic color"
                className="flex items-center gap-1.5"
              >
                {TAG_COLOR_TOKENS.map((token) => {
                  const selected = newColor === token;
                  return (
                    <button
                      key={token}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      aria-label={`Color ${token}`}
                      onClick={() => setNewColor(token)}
                      className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-sm border transition-colors cursor-pointer ${
                        selected
                          ? "border-primary bg-primary-tint"
                          : "border-border bg-surface hover:border-primary"
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`h-3.5 w-3.5 rounded-full ${getTagDotClass(token)}`}
                      />
                    </button>
                  );
                })}
              </div>
            </div>

            <Button type="submit" variant="primary" isLoading={submitting}>
              Create Tag
            </Button>
          </form>
        ) : null}

        {tags.length === 0 ? (
          <p className="text-sm text-text-muted">
            No custom tags yet. Create tags like <strong>#retirement</strong>,{" "}
            <strong>#core</strong>, or <strong>#dividend</strong> to slice your
            portfolio analytics.
          </p>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {tags.map((tag) => {
              const isSelected = activeTagId === tag.id;
              return (
                <div
                  key={tag.id}
                  className="inline-flex items-center gap-1 rounded-full"
                >
                  <TagChip
                    name={tag.name}
                    colorToken={tag.colorToken}
                    count={tag.instrumentCount}
                    selected={isSelected}
                    onClick={() =>
                      onSelectTagFilter(isSelected ? null : tag.id)
                    }
                  />
                  <button
                    type="button"
                    aria-label={`Delete tag #${tag.name}`}
                    disabled={deletingId === tag.id}
                    onClick={() => handleDeleteTag(tag)}
                    className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-transparent text-xs text-text-muted transition-colors hover:border-danger hover:bg-danger-bg hover:text-danger cursor-pointer disabled:opacity-50"
                    title={`Delete #${tag.name}`}
                  >
                    ✕
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
