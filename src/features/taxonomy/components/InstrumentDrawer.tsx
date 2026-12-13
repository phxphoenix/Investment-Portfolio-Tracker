"use client";

import React, { useState } from "react";
import {
  Badge,
  Button,
  Drawer,
  Field,
  Input,
  Select,
  Textarea,
} from "@/components/ui";
import {
  EXPOSURE_REGION_PRESETS,
  type EffectiveInstrumentDto,
  type TagDto,
} from "@/features/taxonomy/contracts";
import { getTagDotClass } from "@/features/taxonomy/components/TagChip";
import type { AssetClass } from "@/lib/contracts/common";

const ASSET_CLASSES: readonly AssetClass[] = [
  "ETF",
  "STOCK",
  "CRYPTO",
  "BOND",
  "COMMODITY",
  "CASH",
];

export interface InstrumentDrawerProps {
  instrument: EffectiveInstrumentDto | null;
  availableTags: TagDto[];
  open: boolean;
  onClose: () => void;
  onSaved: (updated: EffectiveInstrumentDto) => Promise<void> | void;
}

interface InstrumentDrawerFormProps {
  instrument: EffectiveInstrumentDto;
  availableTags: TagDto[];
  onClose: () => void;
  onSaved: (updated: EffectiveInstrumentDto) => Promise<void> | void;
}

function InstrumentDrawerForm({
  instrument,
  availableTags,
  onClose,
  onSaved,
}: InstrumentDrawerFormProps) {
  const [aliasName, setAliasName] = useState(
    instrument.override?.aliasName ?? ""
  );
  const [overrideAssetClass, setOverrideAssetClass] = useState<string>(
    instrument.override?.overrideAssetClass ?? ""
  );
  const [overrideExposureRegion, setOverrideExposureRegion] = useState(
    instrument.override?.overrideExposureRegion ?? ""
  );
  const [notes, setNotes] = useState(instrument.override?.notes ?? "");
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>(() =>
    instrument.tags.map((t) => t.id)
  );
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const currentExposureOptions: string[] = Array.from(
    new Set([
      ...EXPOSURE_REGION_PRESETS,
      ...(overrideExposureRegion &&
      !EXPOSURE_REGION_PRESETS.includes(
        overrideExposureRegion as (typeof EXPOSURE_REGION_PRESETS)[number]
      )
        ? [overrideExposureRegion]
        : []),
    ])
  );

  function toggleTag(tagId: string) {
    setSelectedTagIds((prev) =>
      prev.includes(tagId)
        ? prev.filter((id) => id !== tagId)
        : [...prev, tagId]
    );
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setSaving(true);

    try {
      const overrideRes = await fetch(
        `/api/instruments/${instrument.id}/override`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            aliasName: aliasName.trim() || null,
            overrideAssetClass: overrideAssetClass || null,
            overrideExposureRegion: overrideExposureRegion.trim() || null,
            notes: notes.trim() || null,
          }),
        }
      );

      const overrideJson = await overrideRes.json().catch(() => null);
      if (!overrideRes.ok) {
        setErrorMsg(
          overrideJson?.detail ?? "Failed to save instrument override."
        );
        return;
      }

      const tagsRes = await fetch(`/api/instruments/${instrument.id}/tags`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tagIds: selectedTagIds }),
      });

      const tagsJson = await tagsRes.json().catch(() => null);
      if (!tagsRes.ok) {
        setErrorMsg(
          tagsJson?.detail ?? "Failed to update custom tag assignments."
        );
        return;
      }

      const finalDto: EffectiveInstrumentDto =
        tagsJson?.data ?? overrideJson?.data;
      await onSaved(finalDto);
      onClose();
    } catch {
      setErrorMsg("Network error while saving changes.");
    } finally {
      setSaving(false);
    }
  }

  async function handleResetToGlobal() {
    setErrorMsg(null);
    setResetting(true);

    try {
      const res = await fetch(`/api/instruments/${instrument.id}/override`, {
        method: "DELETE",
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setErrorMsg(json?.detail ?? "Failed to reset override to global.");
        return;
      }
      await onSaved(json.data);
      onClose();
    } catch {
      setErrorMsg("Network error while resetting override.");
    } finally {
      setResetting(false);
    }
  }

  return (
    <>
      <p className="mb-4 text-sm text-text-muted">
        Overrides apply strictly to your account and never mutate the Global
        Instrument Dictionary for other users.
      </p>

      <div className="mb-4 rounded-sm border border-border-subtle bg-bg p-3 text-xs">
        <div className="mb-1.5 flex items-center justify-between">
          <span className="font-bold tracking-wider uppercase text-text-muted">
            Global Defaults
          </span>
          {instrument.hasOverride ? (
            <Badge variant="ok">Overridden</Badge>
          ) : (
            <Badge variant="neutral">Using Global</Badge>
          )}
        </div>
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1">
          <div>
            <dt className="text-text-muted">ISIN</dt>
            <dd className="ui-tabular font-semibold text-text">
              {instrument.isin ?? "—"}
            </dd>
          </div>
          <div>
            <dt className="text-text-muted">Listing</dt>
            <dd className="ui-tabular font-semibold text-text">
              {instrument.mic} · {instrument.listingCountry} (
              {instrument.currency})
            </dd>
          </div>
          <div>
            <dt className="text-text-muted">Global Asset Class</dt>
            <dd className="font-semibold text-text">
              {instrument.globalDefaults.assetClass}
            </dd>
          </div>
          <div>
            <dt className="text-text-muted">Global Exposure</dt>
            <dd className="font-semibold text-text">
              {instrument.globalDefaults.exposureRegion}
            </dd>
          </div>
        </dl>
      </div>

      {errorMsg ? (
        <div
          role="alert"
          className="mb-4 rounded-md border border-danger bg-danger-bg px-3 py-2 text-sm text-danger"
        >
          {errorMsg}
        </div>
      ) : null}

      <form onSubmit={handleSave} className="space-y-4" noValidate>
        <Field
          id="ov-alias"
          label="Custom Display Alias"
          hint={`Leave blank to use global name (${instrument.globalDefaults.name}).`}
        >
          <Input
            id="ov-alias"
            value={aliasName}
            onChange={(e) => setAliasName(e.target.value)}
            placeholder={instrument.globalDefaults.name}
            maxLength={120}
          />
        </Field>

        <Field id="ov-asset-class" label="Asset Class Override">
          <Select
            id="ov-asset-class"
            value={overrideAssetClass}
            onChange={(e) => setOverrideAssetClass(e.target.value)}
          >
            <option value="">
              Use Global Default ({instrument.globalDefaults.assetClass})
            </option>
            {ASSET_CLASSES.map((cls) => (
              <option key={cls} value={cls}>
                {cls}
              </option>
            ))}
          </Select>
        </Field>

        <Field id="ov-exposure" label="Exposure Region Override">
          <Select
            id="ov-exposure"
            value={overrideExposureRegion}
            onChange={(e) => setOverrideExposureRegion(e.target.value)}
          >
            <option value="">
              Use Global Default ({instrument.globalDefaults.exposureRegion})
            </option>
            {currentExposureOptions.map((region) => (
              <option key={region} value={region}>
                {region}
              </option>
            ))}
          </Select>
        </Field>

        <Field id="ov-notes" label="Private Notes">
          <Textarea
            id="ov-notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Optional thesis or allocation notes (private to your tenant)"
            maxLength={500}
          />
        </Field>

        <div>
          <span className="mb-1.5 block text-sm font-semibold text-text">
            Assign Custom Tags
          </span>
          {availableTags.length === 0 ? (
            <p className="text-xs text-text-muted">
              No custom tags created yet. Add tags in the Tag Manager above to
              assign them here.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {availableTags.map((tag) => {
                const checked = selectedTagIds.includes(tag.id);
                return (
                  <button
                    key={tag.id}
                    type="button"
                    role="checkbox"
                    aria-checked={checked}
                    onClick={() => toggleTag(tag.id)}
                    className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3 py-1 text-sm font-semibold transition-colors cursor-pointer ${
                      checked
                        ? "border-primary bg-primary-tint text-primary"
                        : "border-border bg-surface-muted text-text hover:border-primary"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`h-2 w-2 rounded-full ${getTagDotClass(tag.colorToken)}`}
                    />
                    <span>#{tag.name}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-border-subtle pt-4">
          <Button type="submit" variant="primary" isLoading={saving}>
            Save Override
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={!instrument.hasOverride || saving}
            isLoading={resetting}
            onClick={handleResetToGlobal}
          >
            Reset to Global Default
          </Button>
        </div>
      </form>
    </>
  );
}

export function InstrumentDrawer({
  instrument,
  availableTags,
  open,
  onClose,
  onSaved,
}: InstrumentDrawerProps) {
  if (!instrument) return null;

  const formKey = `${instrument.id}:${instrument.override?.updatedAt ?? "global"}:${instrument.tags.map((t) => t.id).join(",")}`;

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={`Override: ${instrument.ticker}`}
      subtitle={`${instrument.globalDefaults.name} · ${instrument.mic} (${instrument.currency})`}
    >
      <InstrumentDrawerForm
        key={formKey}
        instrument={instrument}
        availableTags={availableTags}
        onClose={onClose}
        onSaved={onSaved}
      />
    </Drawer>
  );
}
