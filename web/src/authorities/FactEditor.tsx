import { useMemo, useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { FieldError, fieldBorder, useFormErrors } from "../lib/formErrors";
import { serverField, serverMessage } from "../lib/apiCall";
import { centsToDollars, dollarsToCents } from "../lib/format";
import { Button } from "../ui/Button";
import { FormShell } from "../ui/FormShell";
import { AUTHORITY_PRIMARY_BUTTON_CLASS, AUTHORITY_SECONDARY_BUTTON_CLASS } from "./AuthorityBadges";
import {
  GROUP_LABELS,
  formatCheckedDate,
  safeHttpUrl,
  type AuthorityFactDetail,
  type AuthorityFieldDefinition,
  type AuthoritySourceKind,
  type RateJson,
  type ResearchQualifiers,
} from "./factFormat";

export type FactEditorPayload = {
  fieldKey: string;
  value: unknown;
  qualifiers: ResearchQualifiers;
  sourceUrl: string;
  sourceKind?: AuthoritySourceKind;
  linkedFromUrl?: string;
  quote?: string;
};

export function SaveButton({
  busy,
  embedded,
  label = "Save",
  busyLabel = "Saving…",
  onClick,
  className = "",
}: {
  busy?: boolean;
  embedded?: boolean;
  label?: string;
  busyLabel?: string;
  onClick?: () => void;
  className?: string;
}) {
  return (
    <Button
      type={embedded ? "button" : "submit"}
      size="sm"
      disabled={busy}
      onClick={embedded ? onClick : undefined}
      className={`${AUTHORITY_PRIMARY_BUTTON_CLASS} ${className}`.trim()}
    >
      {busy ? busyLabel : label}
    </Button>
  );
}

type DraftValueState = {
  text: string;
  bool: boolean;
  dateStart: string;
  dateEnd: string;
  rateDollars: string;
  ratePeriod: string;
  rateBasis: string;
  rateBaseLength: string;
  rateOverageDollars: string;
  rateMinimumDollars: string;
};

function initialValueDraft(valueType: AuthorityFieldDefinition["valueType"], raw: unknown): DraftValueState {
  const base: DraftValueState = {
    text: "",
    bool: true,
    dateStart: "",
    dateEnd: "",
    rateDollars: "",
    ratePeriod: "season",
    rateBasis: "per_vessel",
    rateBaseLength: "",
    rateOverageDollars: "",
    rateMinimumDollars: "",
  };
  if (raw === undefined || raw === null) return base;
  switch (valueType) {
    case "boolean":
      return { ...base, bool: Boolean(raw) };
    case "number":
      return { ...base, text: String(raw) };
    case "date_range": {
      const dr = raw as { start?: string; end?: string };
      return { ...base, dateStart: dr.start ?? "", dateEnd: dr.end ?? "" };
    }
    case "rate": {
      const r = raw as Partial<RateJson>;
      return {
        ...base,
        rateDollars: r.amount_cents != null ? centsToDollars(r.amount_cents) : "",
        ratePeriod: r.period ?? "season",
        rateBasis: r.basis ?? "per_vessel",
        rateBaseLength: r.base_length_ft != null ? String(r.base_length_ft) : "",
        rateOverageDollars: r.overage_cents_per_ft != null ? centsToDollars(r.overage_cents_per_ft) : "",
        rateMinimumDollars: r.minimum_cents != null ? centsToDollars(r.minimum_cents) : "",
      };
    }
    default:
      return { ...base, text: typeof raw === "string" ? raw : JSON.stringify(raw) };
  }
}

function buildTypedValue(
  valueType: AuthorityFieldDefinition["valueType"],
  draft: DraftValueState,
): { ok: true; value: unknown } | { ok: false; error: string } {
  switch (valueType) {
    case "boolean":
      return { ok: true, value: draft.bool };
    case "number": {
      const trimmed = draft.text.trim();
      if (!trimmed || Number.isNaN(Number(trimmed))) {
        return { ok: false, error: "Enter a number." };
      }
      return { ok: true, value: Number(trimmed) };
    }
    case "date_range": {
      const start = draft.dateStart.trim();
      const end = draft.dateEnd.trim();
      if (!start || !end) {
        return { ok: false, error: "Enter both start and end dates." };
      }
      return { ok: true, value: { start, end } };
    }
    case "rate": {
      const trimmedAmt = draft.rateDollars.trim();
      if (!trimmedAmt || Number.isNaN(Number(trimmedAmt)) || Number(trimmedAmt) < 0) {
        return { ok: false, error: "Enter a valid dollar amount." };
      }
      const out: RateJson = {
        amount_cents: dollarsToCents(trimmedAmt),
        period: draft.ratePeriod,
        basis: draft.rateBasis,
      };
      const baseLen = draft.rateBaseLength.trim();
      const overage = draft.rateOverageDollars.trim();
      if ((baseLen !== "") !== (overage !== "")) {
        return { ok: false, error: "Enter both base length and overage per foot together." };
      }
      if (baseLen !== "") {
        const n = Number(baseLen);
        const o = Number(overage);
        if (Number.isNaN(n) || n <= 0) {
          return { ok: false, error: "Base length must be greater than 0." };
        }
        if (Number.isNaN(o) || o < 0) {
          return { ok: false, error: "Overage per foot must be 0 or greater." };
        }
        out.base_length_ft = n;
        out.overage_cents_per_ft = dollarsToCents(overage);
      }
      const min = draft.rateMinimumDollars.trim();
      if (min !== "") {
        const m = Number(min);
        if (Number.isNaN(m) || m < 0) {
          return { ok: false, error: "Minimum charge must be 0 or greater." };
        }
        out.minimum_cents = dollarsToCents(min);
      }
      return { ok: true, value: out };
    }
    default: {
      const trimmed = draft.text.trim();
      if (!trimmed) {
        return { ok: false, error: "Enter a value." };
      }
      return { ok: true, value: trimmed };
    }
  }
}

export function FactEditor({
  mode,
  embedded = false,
  fact,
  fields,
  defaultSourceUrl = "",
  onSave,
  onCancel,
  onRemove,
  onMoveUp,
  onMoveDown,
}: {
  mode: "add" | "edit-approved" | "edit-proposed";
  embedded?: boolean;
  fact?: AuthorityFactDetail;
  fields: AuthorityFieldDefinition[];
  defaultSourceUrl?: string;
  onSave: (payload: FactEditorPayload) => Promise<{ ok: boolean; error?: unknown }>;
  onCancel: () => void;
  onRemove?: () => Promise<void>;
  onMoveUp?: () => Promise<void>;
  onMoveDown?: () => Promise<void>;
}) {
  const fe = useFormErrors();
  const approvedFields = useMemo(
    () => fields.filter((f) => f.state === "approved"),
    [fields],
  );
  const [selectedFieldKey, setSelectedFieldKey] = useState(
    fact?.fieldKey ?? approvedFields[0]?.key ?? "",
  );
  const currentField = useMemo(
    () => fields.find((f) => f.key === selectedFieldKey) ?? approvedFields[0],
    [approvedFields, fields, selectedFieldKey],
  );
  const valueType: AuthorityFieldDefinition["valueType"] =
    fact?.valueType ?? currentField?.valueType ?? "text";

  const [draft, setDraft] = useState<DraftValueState>(() =>
    initialValueDraft(valueType, fact?.value),
  );
  const [sourceUrl, setSourceUrl] = useState(fact?.sourceUrl ?? defaultSourceUrl);
  const [sourceKind, setSourceKind] = useState<AuthoritySourceKind>(
    fact?.sourceKind ?? "official",
  );
  const [linkedFromUrl, setLinkedFromUrl] = useState(fact?.linkedFromUrl ?? "");
  const [quote, setQuote] = useState(fact?.quote ?? "");

  const hasInitialQualifiers = Boolean(
    fact?.qualifiers &&
      (fact.qualifiers.residency ||
        fact.qualifiers.vessel_type ||
        fact.qualifiers.use ||
        fact.qualifiers.min_length_ft != null ||
        fact.qualifiers.max_length_ft != null ||
        fact.qualifiers.location),
  );
  const [showQualifiers, setShowQualifiers] = useState(hasInitialQualifiers);
  const [residency, setResidency] = useState<string>(fact?.qualifiers?.residency ?? "");
  const [vesselType, setVesselType] = useState<string>(fact?.qualifiers?.vessel_type ?? "");
  const [useKind, setUseKind] = useState<string>(fact?.qualifiers?.use ?? "");
  const [minLengthFt, setMinLengthFt] = useState<string>(
    fact?.qualifiers?.min_length_ft != null ? String(fact.qualifiers.min_length_ft) : "",
  );
  const [maxLengthFt, setMaxLengthFt] = useState<string>(
    fact?.qualifiers?.max_length_ft != null ? String(fact.qualifiers.max_length_ft) : "",
  );
  const [location, setLocation] = useState<string>(fact?.qualifiers?.location ?? "");

  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const safeSrc = safeHttpUrl(fact?.sourceUrl);
  const confirmedLabel = formatCheckedDate(fact?.lastConfirmedAt ?? fact?.readAt);

  function handleFieldChange(nextKey: string) {
    setSelectedFieldKey(nextKey);
    const nextField = approvedFields.find((f) => f.key === nextKey);
    if (nextField) {
      setDraft(initialValueDraft(nextField.valueType, undefined));
    }
    fe.clearAll();
    setFormError(null);
  }

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    fe.clearAll();
    setFormError(null);

    if (mode === "add" && !selectedFieldKey) {
      fe.setFieldError("fieldKey", "Choose a field.");
      return;
    }

    const built = buildTypedValue(valueType, draft);
    if (!built.ok) {
      fe.setFieldError("value", built.error);
      return;
    }

    if (!sourceUrl.trim()) {
      fe.setFieldError("sourceUrl", "Enter an http or https source URL.");
      return;
    }

    const qualifiers: ResearchQualifiers = {};
    if (residency) qualifiers.residency = residency as ResearchQualifiers["residency"];
    if (vesselType) qualifiers.vessel_type = vesselType as ResearchQualifiers["vessel_type"];
    if (useKind) qualifiers.use = useKind as ResearchQualifiers["use"];
    if (minLengthFt.trim()) {
      const n = Number(minLengthFt.trim());
      if (Number.isNaN(n) || n <= 0) {
        fe.setFieldError("qualifiers", "Min length must be greater than 0.");
        return;
      }
      qualifiers.min_length_ft = n;
    }
    if (maxLengthFt.trim()) {
      const n = Number(maxLengthFt.trim());
      if (Number.isNaN(n) || n <= 0) {
        fe.setFieldError("qualifiers", "Max length must be greater than 0.");
        return;
      }
      qualifiers.max_length_ft = n;
    }
    if (location.trim()) {
      qualifiers.location = location.trim();
    }

    setBusy(true);
    try {
      const res = await onSave({
        fieldKey: selectedFieldKey,
        value: built.value,
        qualifiers,
        sourceUrl: sourceUrl.trim(),
        sourceKind,
        linkedFromUrl: linkedFromUrl.trim() || undefined,
        quote: quote.trim(),
      });
      if (!res.ok) {
        const msg = serverMessage(res.error) ?? "Could not save fact.";
        const field = serverField(res.error);
        const renderedFields = new Set([
          "value",
          "sourceUrl",
          "sourceKind",
          "quote",
          "qualifiers",
          ...(mode === "add" ? ["fieldKey"] : []),
          ...(sourceKind === "vendor_portal" || linkedFromUrl.trim() !== ""
            ? ["linkedFromUrl"]
            : []),
        ]);
        if (field && renderedFields.has(field)) {
          fe.setFieldError(field, msg);
        } else {
          setFormError(msg);
        }
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleRemove() {
    if (!onRemove) return;
    setRemoving(true);
    try {
      await onRemove();
    } finally {
      setRemoving(false);
    }
  }

  return (
    <FormShell
      embedded={embedded}
      onSubmit={submit}
      className="mt-2 space-y-3 rounded-xl border border-tideline-line bg-tideline-deep p-3 text-left"
    >
      {mode === "add" && (
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-tideline-slate">Field</span>
          <select
            aria-label="Field"
            value={selectedFieldKey}
            onChange={(e) => handleFieldChange(e.target.value)}
            className={`w-full rounded-lg border bg-tideline-paper px-2.5 py-1.5 text-xs text-tideline-abyss ${fieldBorder(fe.errors.fieldKey)}`}
          >
            {approvedFields.map((f) => (
              <option key={f.key} value={f.key}>
                {GROUP_LABELS[f.groupKey]} — {f.label}
              </option>
            ))}
          </select>
          <FieldError msg={fe.errors.fieldKey} />
        </label>
      )}

      {mode === "edit-approved" && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-tideline-muted">
          <div className="flex flex-wrap items-center gap-2">
            {confirmedLabel && <span>Confirmed {confirmedLabel}</span>}
            {safeSrc && (
              <a
                href={safeSrc}
                target="_blank"
                rel="noreferrer"
                draggable={false}
                onClick={(e) => e.stopPropagation()}
                className="text-tideline-abyss underline hover:text-tideline-magenta"
              >
                Source ↗
              </a>
            )}
          </div>
          {(onMoveUp || onMoveDown) && (
            <div className="flex items-center gap-1">
              {onMoveUp && (
                <button
                  type="button"
                  onClick={() => void onMoveUp()}
                  className="rounded border border-tideline-line bg-tideline-paper px-2 py-0.5 text-xs text-tideline-slate hover:bg-tideline-fog"
                >
                  Move up
                </button>
              )}
              {onMoveDown && (
                <button
                  type="button"
                  onClick={() => void onMoveDown()}
                  className="rounded border border-tideline-line bg-tideline-paper px-2 py-0.5 text-xs text-tideline-slate hover:bg-tideline-fog"
                >
                  Move down
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Typed value input */}
      <div>
        {valueType === "boolean" ? (
          <label className="flex items-center gap-2 text-xs font-medium text-tideline-slate">
            <input
              type="checkbox"
              aria-label="Value"
              checked={draft.bool}
              onChange={(e) => {
                fe.clearField("value");
                setDraft((d) => ({ ...d, bool: e.target.checked }));
              }}
            />
            <span>Yes (available / required)</span>
          </label>
        ) : valueType === "date_range" ? (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-tideline-slate">Start (MM-DD or YYYY-MM-DD)</span>
              <input
                type="text"
                aria-label="Start date"
                value={draft.dateStart}
                placeholder="05-15"
                onChange={(e) => {
                  fe.clearField("value");
                  setDraft((d) => ({ ...d, dateStart: e.target.value }));
                }}
                className={`w-full rounded-lg border border-tideline-line bg-tideline-paper px-2.5 py-1.5 text-xs text-tideline-abyss ${fieldBorder(fe.errors.value)}`}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-tideline-slate">End (MM-DD or YYYY-MM-DD)</span>
              <input
                type="text"
                aria-label="End date"
                value={draft.dateEnd}
                placeholder="10-15"
                onChange={(e) => {
                  fe.clearField("value");
                  setDraft((d) => ({ ...d, dateEnd: e.target.value }));
                }}
                className={`w-full rounded-lg border border-tideline-line bg-tideline-paper px-2.5 py-1.5 text-xs text-tideline-abyss ${fieldBorder(fe.errors.value)}`}
              />
            </label>
          </div>
        ) : valueType === "rate" ? (
          <div className="space-y-2">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-tideline-slate">Amount ($)</span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  aria-label="Amount ($)"
                  value={draft.rateDollars}
                  placeholder="200.00"
                  onChange={(e) => {
                    fe.clearField("value");
                    setDraft((d) => ({ ...d, rateDollars: e.target.value }));
                  }}
                  className={`w-full rounded-lg border border-tideline-line bg-tideline-paper px-2.5 py-1.5 text-xs text-tideline-abyss ${fieldBorder(fe.errors.value)}`}
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-tideline-slate">Period</span>
                <select
                  aria-label="Rate period"
                  value={draft.ratePeriod}
                  onChange={(e) => {
                    fe.clearField("value");
                    setDraft((d) => ({ ...d, ratePeriod: e.target.value }));
                  }}
                  className="w-full rounded-lg border border-tideline-line bg-tideline-paper px-2 py-1.5 text-xs text-tideline-abyss"
                >
                  <option value="season">Season</option>
                  <option value="year">Year</option>
                  <option value="month">Month</option>
                  <option value="week">Week</option>
                  <option value="night">Night</option>
                  <option value="hour">Hour</option>
                  <option value="once">One-time</option>
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-tideline-slate">Basis</span>
                <select
                  aria-label="Rate basis"
                  value={draft.rateBasis}
                  onChange={(e) => {
                    fe.clearField("value");
                    setDraft((d) => ({ ...d, rateBasis: e.target.value }));
                  }}
                  className="w-full rounded-lg border border-tideline-line bg-tideline-paper px-2 py-1.5 text-xs text-tideline-abyss"
                >
                  <option value="per_vessel">Per vessel</option>
                  <option value="per_foot">Per foot</option>
                </select>
              </label>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <label className="block">
                <span className="mb-1 block text-[11px] text-tideline-muted">Base length (ft, opt.)</span>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  aria-label="Base length (ft)"
                  value={draft.rateBaseLength}
                  onChange={(e) => {
                    fe.clearField("value");
                    setDraft((d) => ({ ...d, rateBaseLength: e.target.value }));
                  }}
                  className="w-full rounded-lg border border-tideline-line bg-tideline-paper px-2 py-1 text-xs text-tideline-abyss"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-[11px] text-tideline-muted">Overage $/ft (opt.)</span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  aria-label="Overage ($/ft)"
                  value={draft.rateOverageDollars}
                  onChange={(e) => {
                    fe.clearField("value");
                    setDraft((d) => ({ ...d, rateOverageDollars: e.target.value }));
                  }}
                  className="w-full rounded-lg border border-tideline-line bg-tideline-paper px-2 py-1 text-xs text-tideline-abyss"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-[11px] text-tideline-muted">Minimum $ (opt.)</span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  aria-label="Minimum ($)"
                  value={draft.rateMinimumDollars}
                  onChange={(e) => {
                    fe.clearField("value");
                    setDraft((d) => ({ ...d, rateMinimumDollars: e.target.value }));
                  }}
                  className="w-full rounded-lg border border-tideline-line bg-tideline-paper px-2 py-1 text-xs text-tideline-abyss"
                />
              </label>
            </div>
          </div>
        ) : (
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-tideline-slate">
              Value{currentField?.unit ? ` (${currentField.unit})` : ""}
            </span>
            <input
              type={
                valueType === "number"
                  ? "number"
                  : valueType === "email"
                    ? "email"
                    : valueType === "link"
                      ? "url"
                      : "text"
              }
              step={valueType === "number" ? "any" : undefined}
              aria-label="Value"
              value={draft.text}
              onChange={(e) => {
                fe.clearField("value");
                setDraft((d) => ({ ...d, text: e.target.value }));
              }}
              className={`w-full rounded-lg border bg-tideline-paper px-2.5 py-1.5 text-xs text-tideline-abyss ${fieldBorder(fe.errors.value)}`}
            />
          </label>
        )}
        <FieldError msg={fe.errors.value} />
      </div>

      {/* Source URL & Source kind */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <label className="block sm:col-span-2">
          <span className="mb-1 block text-xs font-medium text-tideline-slate">Source URL</span>
          <input
            type="url"
            aria-label="Source URL"
            value={sourceUrl}
            placeholder="https://www.town.gov/harbor"
            onChange={(e) => {
              fe.clearField("sourceUrl");
              setSourceUrl(e.target.value);
            }}
            className={`w-full rounded-lg border bg-tideline-paper px-2.5 py-1.5 text-xs text-tideline-abyss ${fieldBorder(fe.errors.sourceUrl)}`}
          />
          <FieldError msg={fe.errors.sourceUrl} />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-tideline-slate">Source kind</span>
          <select
            aria-label="Source kind"
            value={sourceKind}
            onChange={(e) => {
              fe.clearField("sourceKind");
              setSourceKind(e.target.value as AuthoritySourceKind);
            }}
            className={`w-full rounded-lg border bg-tideline-paper px-2 py-1.5 text-xs text-tideline-abyss ${fieldBorder(fe.errors.sourceKind)}`}
          >
            <option value="official">Official</option>
            <option value="state">State</option>
            <option value="vendor_portal">Vendor portal</option>
          </select>
          <FieldError msg={fe.errors.sourceKind} />
        </label>
      </div>

      {(sourceKind === "vendor_portal" || linkedFromUrl !== "") && (
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-tideline-slate">Linked from URL (official or state page)</span>
          <input
            type="url"
            aria-label="Linked from URL"
            value={linkedFromUrl}
            placeholder="https://www.town.gov/harbor"
            onChange={(e) => {
              fe.clearField("linkedFromUrl");
              setLinkedFromUrl(e.target.value);
            }}
            className={`w-full rounded-lg border bg-tideline-paper px-2.5 py-1.5 text-xs text-tideline-abyss ${fieldBorder(fe.errors.linkedFromUrl)}`}
          />
          <FieldError msg={fe.errors.linkedFromUrl} />
        </label>
      )}

      <label className="block">
        <span className="mb-1 block text-xs font-medium text-tideline-slate">Quote (optional)</span>
        <input
          type="text"
          maxLength={300}
          aria-label="Quote"
          value={quote}
          onChange={(e) => {
            fe.clearField("quote");
            setQuote(e.target.value);
          }}
          className={`w-full rounded-lg border bg-tideline-paper px-2.5 py-1.5 text-xs text-tideline-abyss ${fieldBorder(fe.errors.quote)}`}
        />
        <FieldError msg={fe.errors.quote} />
      </label>

      {/* Optional qualifiers */}
      <div>
        <button
          type="button"
          onClick={() => setShowQualifiers((v) => !v)}
          className="text-xs font-medium text-tideline-slate underline hover:text-tideline-abyss"
        >
          {showQualifiers ? "Hide qualifiers" : "Add qualifiers (residency, vessel, length, location)"}
        </button>
        {showQualifiers && (
          <div className="mt-2 grid grid-cols-1 gap-2 rounded-lg border border-tideline-line bg-tideline-paper p-2.5 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block text-[11px] text-tideline-muted">Residency</span>
              <select
                aria-label="Residency"
                value={residency}
                onChange={(e) => {
                  fe.clearField("qualifiers");
                  setResidency(e.target.value);
                }}
                className="w-full rounded border border-tideline-line bg-tideline-paper px-2 py-1 text-xs text-tideline-abyss"
              >
                <option value="">Any</option>
                <option value="resident">Resident</option>
                <option value="non_resident">Non-resident</option>
                <option value="taxpayer">Taxpayer</option>
                <option value="non_taxpayer">Non-taxpayer</option>
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] text-tideline-muted">Vessel type</span>
              <select
                aria-label="Vessel type"
                value={vesselType}
                onChange={(e) => {
                  fe.clearField("qualifiers");
                  setVesselType(e.target.value);
                }}
                className="w-full rounded border border-tideline-line bg-tideline-paper px-2 py-1 text-xs text-tideline-abyss"
              >
                <option value="">Any</option>
                <option value="powerboat">Powerboat</option>
                <option value="sailboat">Sailboat</option>
                <option value="dinghy">Dinghy</option>
                <option value="kayak">Kayak</option>
                <option value="pwc">PWC</option>
                <option value="other">Other</option>
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] text-tideline-muted">Use</span>
              <select
                aria-label="Use"
                value={useKind}
                onChange={(e) => {
                  fe.clearField("qualifiers");
                  setUseKind(e.target.value);
                }}
                className="w-full rounded border border-tideline-line bg-tideline-paper px-2 py-1 text-xs text-tideline-abyss"
              >
                <option value="">Any</option>
                <option value="recreational">Recreational</option>
                <option value="commercial">Commercial</option>
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] text-tideline-muted">Location</span>
              <input
                type="text"
                maxLength={120}
                aria-label="Qualifier location"
                value={location}
                onChange={(e) => {
                  fe.clearField("qualifiers");
                  setLocation(e.target.value);
                }}
                className="w-full rounded border border-tideline-line bg-tideline-paper px-2 py-1 text-xs text-tideline-abyss"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] text-tideline-muted">Min length (ft)</span>
              <input
                type="number"
                step="0.5"
                min="0"
                aria-label="Min length (ft)"
                value={minLengthFt}
                onChange={(e) => {
                  fe.clearField("qualifiers");
                  setMinLengthFt(e.target.value);
                }}
                className="w-full rounded border border-tideline-line bg-tideline-paper px-2 py-1 text-xs text-tideline-abyss"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] text-tideline-muted">Max length (ft)</span>
              <input
                type="number"
                step="0.5"
                min="0"
                aria-label="Max length (ft)"
                value={maxLengthFt}
                onChange={(e) => {
                  fe.clearField("qualifiers");
                  setMaxLengthFt(e.target.value);
                }}
                className="w-full rounded border border-tideline-line bg-tideline-paper px-2 py-1 text-xs text-tideline-abyss"
              />
            </label>
          </div>
        )}
        <FieldError msg={fe.errors.qualifiers} />
      </div>

      {formError && <p className="text-xs text-tideline-magenta">{formError}</p>}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div className="flex items-center gap-2">
          {mode === "add" ? (
            <Button
              type={embedded ? "button" : "submit"}
              size="sm"
              disabled={busy}
              className={AUTHORITY_PRIMARY_BUTTON_CLASS}
              onClick={embedded ? () => void submit() : undefined}
            >
              {busy ? "Publishing…" : "Publish fact"}
            </Button>
          ) : (
            <SaveButton
              busy={busy}
              embedded={embedded}
              label={mode === "edit-proposed" ? "Save & approve" : "Save"}
              onClick={() => void submit()}
            />
          )}
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={busy || removing}
            className={AUTHORITY_SECONDARY_BUTTON_CLASS}
            onClick={onCancel}
          >
            Cancel
          </Button>
        </div>

        {mode === "edit-approved" && onRemove && (
          <button
            type="button"
            disabled={busy || removing}
            onClick={() => void handleRemove()}
            className="rounded-lg border border-tideline-magenta/45 bg-tideline-paper px-2.5 py-1 text-xs font-medium text-tideline-magenta hover:bg-tideline-magenta/5 disabled:opacity-50"
          >
            {removing ? "Removing…" : "Remove from town sheet"}
          </button>
        )}
      </div>
    </FormShell>
  );
}

// Unused import suppression check: components type is exported via factFormat.
export type _UsedComponents = components["schemas"]["AuthorityFactDetail"];
