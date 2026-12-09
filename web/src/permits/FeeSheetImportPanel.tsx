import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverField, serverMessage } from "../lib/apiCall";
import { apiPath } from "../lib/appBase";
import { centsToDollars, dollarsToCents, PERIODS } from "../lib/format";
import { FieldError, fieldBorder, useFormErrors } from "../lib/formErrors";
import { glCodeUsable } from "../lib/glCode";
import { postForm } from "../lib/postForm";
import { slugify } from "../lib/slugify";
import { Button } from "../ui/Button";
import { FormShell } from "../ui/FormShell";
import { GLCodeSelect } from "../ui/GLCodeSelect";

type GLCode = components["schemas"]["GLCode"];
type InventoryRoot = components["schemas"]["InventoryRoot"];
type PermitField = components["schemas"]["PermitField"];
type FeeSheetPreviewResponse = components["schemas"]["FeeSheetPreviewResponse"];
type FeeSheetPreviewRow = components["schemas"]["FeeSheetPreviewRow"];
type FeeSheetCommitRow = components["schemas"]["FeeSheetCommitRow"];

type SpatialMode = FeeSheetCommitRow["spatialMode"];
type PricingMode = FeeSheetCommitRow["pricingMode"];
type BillingPeriod = FeeSheetCommitRow["billingPeriod"];
type ExpirationMode = FeeSheetCommitRow["expirationMode"];
type FieldType = PermitField["type"];

type EditableRow = {
  key: string;
  sourceLine?: number | null;
  name: string;
  slug: string;
  slugTouched: boolean;
  description: string;
  descriptionDirty: boolean;
  standardConditions: string;
  standardConditionsDirty: boolean;
  priceDollars: string;
  pricingMode: PricingMode;
  minimumChargeDollars: string;
  requiresVessel: boolean;
  billingPeriod: BillingPeriod;
  expirationMode: ExpirationMode;
  expirationIntervalMonths: string;
  renewable: boolean;
  renewalGraceDays: string;
  active: boolean;
  glCodeId: string | null;
  glCodeHint: string;
  spatialMode: SpatialMode;
  inventoryRootId: string;
  action: "create" | "update";
  targetPermitTypeId: string | null;
  matchedPermitTypeName: string | null;
  matchedPermitTypeSpatialMode: string | null;
  updateConfirmed: boolean;
  requiredFields: PermitField[];
  warnings: string[];
};

const FIELD_TYPES: FieldType[] = ["text", "number", "date", "select", "boolean", "document"];

const EXPIRATION_MODES: [ExpirationMode, string][] = [
  ["billing_period", "When the billing period ends"],
  ["none", "Never"],
  ["interval", "Every N months"],
  ["calendar_year_end", "End of calendar year"],
];

const SPATIAL_MODES: [Exclude<SpatialMode, "mooring">, string][] = [
  ["none", "Anywhere in town"],
  ["area", "One designated area"],
  ["inventory", "Locations and spots"],
];

function toEditableRow(r: FeeSheetPreviewRow, index: number): EditableRow {
  return {
    key: `row-${index}-${r.slug}`,
    sourceLine: r.sourceLine,
    name: r.name,
    slug: r.slug,
    slugTouched: r.action === "update",
    description: r.description,
    descriptionDirty: false,
    standardConditions: r.standardConditions,
    standardConditionsDirty: false,
    priceDollars: centsToDollars(r.priceCents),
    pricingMode: r.pricingMode,
    minimumChargeDollars: centsToDollars(r.minimumChargeCents),
    requiresVessel: r.requiresVessel,
    billingPeriod: r.billingPeriod,
    expirationMode: r.expirationMode,
    expirationIntervalMonths: String(r.expirationIntervalMonths > 0 ? r.expirationIntervalMonths : 12),
    renewable: r.renewable,
    renewalGraceDays: String(r.renewalGraceDays ?? 0),
    active: r.active,
    glCodeId: r.suggestedGlCodeId ?? null,
    glCodeHint: r.glCodeHint,
    spatialMode: r.suggestedSpatialMode,
    inventoryRootId: r.suggestedInventoryRootId ?? "",
    action: r.action,
    targetPermitTypeId: r.matchedPermitTypeId ?? null,
    matchedPermitTypeName: r.matchedPermitTypeName ?? null,
    matchedPermitTypeSpatialMode: r.matchedPermitTypeSpatialMode ?? null,
    updateConfirmed: false,
    requiredFields: r.requiredFields ?? [],
    warnings: r.warnings ?? [],
  };
}

function normalizeServerFieldKey(raw: string): string {
  return raw.replace(/\[(\d+)\]/g, ".$1");
}

function focusField(fieldKey: string) {
  const normalized = fieldKey.replace(/\./g, "-");
  const el = document.getElementById(`fs-${normalized}`) ?? document.getElementById(`fs-rows-${normalized}`);
  el?.scrollIntoView({ block: "center" });
  el?.focus();
}

export function FeeSheetImportPanel({
  glCodes,
  onCreateGLCode,
  onImported,
  onClose,
  embedded,
}: {
  glCodes: GLCode[];
  onCreateGLCode: (code: string) => Promise<GLCode | null>;
  onImported: () => Promise<void> | void;
  onClose: () => void;
  embedded?: boolean;
}) {
  const flash = useFlash();
  const fe = useFormErrors();

  const [roots, setRoots] = useState<InventoryRoot[]>([]);
  const [rootsLoaded, setRootsLoaded] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [fileError, setFileError] = useState("");
  const [previewMeta, setPreviewMeta] = useState<{
    filename: string;
    sourceFormat: FeeSheetPreviewResponse["sourceFormat"];
    warnings: string[];
  } | null>(null);
  const [rows, setRows] = useState<EditableRow[]>([]);

  useEffect(() => {
    let cancelled = false;
    void api.GET("/admin/inventory").then(({ data, response }) => {
      if (cancelled) return;
      if (response.ok && data) setRoots(data);
      setRootsLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  function updateRow(idx: number, patch: Partial<EditableRow>) {
    setRows((cur) => cur.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  }

  function removeRow(idx: number) {
    fe.setErrors((prev) => {
      const next: Record<string, string> = {};
      for (const [k, msg] of Object.entries(prev)) {
        const m = /^rows\.(\d+)\.(.+)$/.exec(k);
        if (!m) {
          next[k] = msg;
          continue;
        }
        const rowNum = parseInt(m[1]!, 10);
        if (rowNum < idx) {
          next[k] = msg;
        } else if (rowNum > idx) {
          next[`rows.${rowNum - 1}.${m[2]}`] = msg;
        }
      }
      return next;
    });
    setRows((cur) => cur.filter((_, i) => i !== idx));
  }

  async function onFileSelected(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setFileError("");
    fe.clearAll();
    setUploading(true);
    const fd = new FormData();
    fd.append("file", file);
    const res = await postForm(apiPath("/admin/permit-types/fee-sheet/preview"), fd);
    setUploading(false);

    if (!res.ok) {
      setPreviewMeta(null);
      setRows([]);
      setFileError(res.message);
      flash.error(res.message);
      return;
    }

    const data = res.body as FeeSheetPreviewResponse;
    setPreviewMeta({
      filename: data.filename,
      sourceFormat: data.sourceFormat,
      warnings: data.warnings ?? [],
    });
    setRows((data.rows ?? []).map(toEditableRow));
  }

  async function commitImport(e?: FormEvent) {
    e?.preventDefault();
    fe.clearAll();
    if (rows.length === 0) {
      flash.error("Upload a fee sheet with at least one permit type.");
      return;
    }

    const errs: Record<string, string> = {};
    const seenSlugs = new Map<string, number>();
    const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
    rows.forEach((r, i) => {
      if (!r.name.trim()) errs[`rows.${i}.name`] = "Name is required.";
      const trimmedSlug = r.slug.trim().toLowerCase();
      if (trimmedSlug !== "") {
        if (!slugPattern.test(trimmedSlug)) {
          errs[`rows.${i}.slug`] = "Use only lowercase letters, numbers, and hyphens.";
        } else {
          const prevIdx = seenSlugs.get(trimmedSlug);
          if (prevIdx !== undefined) {
            errs[`rows.${i}.slug`] = `Link/slug "${trimmedSlug}" duplicates row ${prevIdx + 1}. Change one to avoid a collision.`;
          } else {
            seenSlugs.set(trimmedSlug, i);
          }
        }
      } else {
        const derived = slugify(r.name);
        if (derived) {
          const prevIdx = seenSlugs.get(derived);
          if (prevIdx !== undefined) {
            errs[`rows.${i}.slug`] = `Link/slug "${derived}" duplicates row ${prevIdx + 1}. Enter a different link/slug.`;
          } else {
            seenSlugs.set(derived, i);
          }
        }
      }
      const priceCents = dollarsToCents(r.priceDollars);
      if (r.priceDollars.trim() === "" || Number.isNaN(priceCents) || priceCents < 0) {
        errs[`rows.${i}.priceCents`] = "Enter a valid price (0 or more).";
      }
      if (!r.glCodeId) {
        errs[`rows.${i}.glCodeId`] = "Choose a GL code.";
      } else if (r.active && glCodes.length > 0 && !glCodeUsable(glCodes.find((c) => c.id === r.glCodeId))) {
        errs[`rows.${i}.glCodeId`] = "Choose an active GL code before making this permit type active.";
      }
      if (r.spatialMode === "inventory" && !r.inventoryRootId) {
        errs[`rows.${i}.inventoryRootId`] = "Choose an inventory location.";
      }
      if (r.action === "update" && !r.updateConfirmed) {
        errs[`rows.${i}.updateConfirmed`] = "Confirm updating this existing permit type.";
      }
      if (r.expirationMode === "interval") {
        const months = parseInt(r.expirationIntervalMonths, 10);
        if (Number.isNaN(months) || months < 1) {
          errs[`rows.${i}.expirationIntervalMonths`] = "Enter at least 1 month.";
        }
      }
      for (const f of r.requiredFields) {
        if (!f.label.trim()) {
          errs[`rows.${i}.requiredFields`] = "Every required field needs a label.";
          break;
        }
        if (f.type === "select") {
          const opts = (f.options ?? []).map((o) => o.trim()).filter(Boolean);
          if (opts.length === 0) {
            errs[`rows.${i}.requiredFields`] = `Add at least one option for select field "${f.label.trim()}".`;
            break;
          }
        }
      }
    });

    if (Object.keys(errs).length > 0) {
      fe.setErrors(errs);
      flash.error("Please fix the highlighted rows.");
      const first = Object.keys(errs)[0];
      if (first) focusField(first);
      return;
    }

    const payload: FeeSheetCommitRow[] = rows.map((r) => ({
      name: r.name.trim(),
      slug: r.slug.trim().toLowerCase() || undefined,
      description: r.action === "update" && !r.descriptionDirty && r.description.trim() === "" ? undefined : r.description.trim(),
      standardConditions:
        r.action === "update" && !r.standardConditionsDirty && r.standardConditions.trim() === ""
          ? undefined
          : r.standardConditions.trim(),
      priceCents: dollarsToCents(r.priceDollars),
      pricingMode: r.pricingMode,
      minimumChargeCents: r.pricingMode === "per_foot" ? dollarsToCents(r.minimumChargeDollars || "0") : 0,
      requiresVessel: r.requiresVessel || r.pricingMode === "per_foot" || r.spatialMode === "mooring",
      billingPeriod: r.billingPeriod,
      expirationMode: r.expirationMode,
      expirationIntervalMonths: r.expirationMode === "interval" ? parseInt(r.expirationIntervalMonths, 10) : 0,
      renewable: r.renewable,
      renewalGraceDays: r.renewable ? Math.max(0, parseInt(r.renewalGraceDays || "0", 10) || 0) : 0,
      active: r.active,
      glCodeId: r.glCodeId ?? "",
      spatialMode: r.spatialMode,
      inventoryRootId: r.spatialMode === "inventory" && r.inventoryRootId ? r.inventoryRootId : null,
      requiredFields: r.requiredFields.map((f) => ({
        label: f.label.trim(),
        type: f.type,
        requirement: f.requirement ?? "required_to_submit",
        options: f.type === "select" ? (f.options ?? []).map((o) => o.trim()).filter(Boolean) : [],
        config: f.config,
        hmAssigned: !!f.hmAssigned,
      })),
      action: r.action,
      targetPermitTypeId: r.action === "update" ? r.targetPermitTypeId : null,
      updateConfirmed: r.action === "update" ? r.updateConfirmed : false,
    }));

    setCommitting(true);
    await apiCall(
      () => api.POST("/admin/permit-types/fee-sheet/commit", { body: { rows: payload } }),
      {
        flash,
        onSuccess: async (res) => {
          const total = (res?.created ?? 0) + (res?.updated ?? 0);
          flash.success(`Imported ${total} permit ${total === 1 ? "type" : "types"}.`);
          setPreviewMeta(null);
          setRows([]);
          await onImported();
          onClose();
        },
        onError: (status, body) => {
          if (status === 400 || status === 409) {
            const msg = serverMessage(body);
            const rawField = serverField(body);
            if (rawField && msg) {
              const key = normalizeServerFieldKey(rawField);
              fe.setFieldError(key, msg);
              focusField(key);
              flash.error(msg);
              return true;
            }
          }
          return false;
        },
      },
    );
    setCommitting(false);
  }

  const newCount = rows.filter((r) => r.action === "create").length;
  const updateCount = rows.filter((r) => r.action === "update").length;

  return (
    <section
      aria-label="Import fee sheet"
      className="mb-6 rounded-xl border border-slate-200 bg-white p-5 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Import fee sheet</h2>
          <p className="text-sm text-slate-600 mt-1">
            Upload a CSV, Excel (.xlsx), PDF, or photo of your fee sheet. Review and confirm each permit type before saving.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={apiPath("/admin/permit-types/fee-sheet-template")}
            download="permit-types-fee-sheet-template.csv"
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Download CSV template
          </a>
          <button
            type="button"
            onClick={onClose}
            className="text-sm text-slate-500 hover:text-slate-800 px-2 py-1"
          >
            Close
          </button>
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
        <label className="block">
          <span className="block text-sm font-medium text-slate-700 mb-1">Fee sheet file</span>
          <input
            id="fs-file"
            type="file"
            accept=".csv,.xlsx,.pdf,image/png,image/jpeg,image/webp,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/pdf"
            disabled={uploading || committing}
            onChange={(e) => void onFileSelected(e)}
            className={`block w-full text-sm text-slate-700 rounded-lg border bg-white p-1.5 ${fieldBorder(fileError)}`}
          />
        </label>
        <FieldError msg={fileError} />
        {uploading && <p className="text-sm text-slate-600">Reading fee sheet…</p>}
        {previewMeta && !uploading && (
          <p className="text-xs text-slate-500">
            Loaded {previewMeta.filename} ({previewMeta.sourceFormat.toUpperCase()})
          </p>
        )}
      </div>

      {previewMeta && previewMeta.warnings.length > 0 && (
        <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-medium">Notes from this file</p>
          <ul className="list-disc pl-5 mt-1 space-y-0.5">
            {previewMeta.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {rows.length > 0 && (
        <FormShell embedded={embedded} onSubmit={(e) => void commitImport(e)} className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
            <p className="text-sm font-medium text-slate-800 tabular-nums">
              {rows.length} permit {rows.length === 1 ? "type" : "types"} found · {newCount} new · {updateCount} update{updateCount === 1 ? "" : "s"}
            </p>
          </div>

          <div className="space-y-4">
            {rows.map((r, i) => {
              const isMooringLocked = r.action === "update" && r.matchedPermitTypeSpatialMode === "mooring";
              return (
                <div key={r.key} className="rounded-lg border border-slate-200 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-medium text-slate-500 tabular-nums">
                        Row {i + 1}
                        {r.sourceLine ? ` (line ${r.sourceLine})` : ""}
                      </span>
                      {r.action === "update" ? (
                        <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800">
                          Update · {r.matchedPermitTypeName ?? r.name}
                        </span>
                      ) : (
                        <span className="rounded-full bg-green-100 px-2.5 py-0.5 text-xs font-medium text-green-800">
                          New
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => removeRow(i)}
                      className="text-xs text-red-600 hover:underline"
                    >
                      Remove
                    </button>
                  </div>

                  {r.warnings.length > 0 && (
                    <div className="rounded-md border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900 space-y-1">
                      {r.warnings.map((w, wi) => (
                        <p key={wi}>{w}</p>
                      ))}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block">
                        <span className="block text-xs font-medium text-slate-600 mb-1">Name *</span>
                        <input
                          id={`fs-rows-${i}-name`}
                          className={`w-full rounded-lg border px-3 py-1.5 text-sm ${fieldBorder(fe.errors[`rows.${i}.name`])}`}
                          value={r.name}
                          onChange={(e) => {
                            const nextName = e.target.value;
                            fe.clearField(`rows.${i}.name`);
                            if (r.action === "create" && !r.slugTouched) {
                              fe.clearField(`rows.${i}.slug`);
                              updateRow(i, { name: nextName, slug: slugify(nextName) });
                            } else {
                              updateRow(i, { name: nextName });
                            }
                          }}
                        />
                      </label>
                      <FieldError msg={fe.errors[`rows.${i}.name`]} />
                    </div>

                    <div>
                      <label className="block">
                        <span className="block text-xs font-medium text-slate-600 mb-1">Link / slug</span>
                        <input
                          id={`fs-rows-${i}-slug`}
                          className={`w-full rounded-lg border px-3 py-1.5 text-sm font-mono ${fieldBorder(fe.errors[`rows.${i}.slug`])}`}
                          value={r.slug}
                          onChange={(e) => {
                            fe.clearField(`rows.${i}.slug`);
                            updateRow(i, { slug: e.target.value, slugTouched: true });
                          }}
                        />
                      </label>
                      <FieldError msg={fe.errors[`rows.${i}.slug`]} />
                    </div>

                    <div>
                      <label className="block">
                        <span className="block text-xs font-medium text-slate-600 mb-1">
                          {r.pricingMode === "per_foot" ? "Rate (USD per foot) *" : "Price (USD) *"}
                        </span>
                        <input
                          id={`fs-rows-${i}-priceCents`}
                          type="number"
                          min="0"
                          step="0.01"
                          className={`w-full rounded-lg border px-3 py-1.5 text-sm tabular-nums ${fieldBorder(fe.errors[`rows.${i}.priceCents`])}`}
                          value={r.priceDollars}
                          onChange={(e) => {
                            fe.clearField(`rows.${i}.priceCents`);
                            updateRow(i, { priceDollars: e.target.value });
                          }}
                        />
                      </label>
                      <FieldError msg={fe.errors[`rows.${i}.priceCents`]} />
                    </div>

                    <label className="block">
                      <span className="block text-xs font-medium text-slate-600 mb-1">Pricing mode</span>
                      <select
                        id={`fs-rows-${i}-pricingMode`}
                        className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                        value={r.pricingMode}
                        onChange={(e) => {
                          const pricingMode = e.target.value as PricingMode;
                          updateRow(i, {
                            pricingMode,
                            requiresVessel: pricingMode === "per_foot" ? true : r.requiresVessel,
                          });
                        }}
                      >
                        <option value="flat">Flat fee</option>
                        <option value="per_foot">Per foot of vessel length</option>
                      </select>
                    </label>

                    <label className="block">
                      <span className="block text-xs font-medium text-slate-600 mb-1">Billing frequency</span>
                      <select
                        id={`fs-rows-${i}-billingPeriod`}
                        className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                        value={r.billingPeriod}
                        onChange={(e) => updateRow(i, { billingPeriod: e.target.value as BillingPeriod })}
                      >
                        {PERIODS.map(([val, lbl]) => (
                          <option key={val} value={val}>
                            {lbl}
                          </option>
                        ))}
                      </select>
                    </label>

                    {r.pricingMode === "per_foot" && (
                      <label className="block">
                        <span className="block text-xs font-medium text-slate-600 mb-1">Minimum charge (USD)</span>
                        <input
                          id={`fs-rows-${i}-minimumChargeCents`}
                          type="number"
                          min="0"
                          step="0.01"
                          className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm tabular-nums"
                          value={r.minimumChargeDollars}
                          onChange={(e) => updateRow(i, { minimumChargeDollars: e.target.value })}
                        />
                      </label>
                    )}

                    <label className="block">
                      <span className="block text-xs font-medium text-slate-600 mb-1">Expires</span>
                      <select
                        id={`fs-rows-${i}-expirationMode`}
                        className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                        value={r.expirationMode}
                        onChange={(e) => updateRow(i, { expirationMode: e.target.value as ExpirationMode })}
                      >
                        {EXPIRATION_MODES.map(([val, lbl]) => (
                          <option key={val} value={val}>
                            {lbl}
                          </option>
                        ))}
                      </select>
                    </label>

                    {r.expirationMode === "interval" && (
                      <div>
                        <label className="block">
                          <span className="block text-xs font-medium text-slate-600 mb-1">Interval (months)</span>
                          <input
                            id={`fs-rows-${i}-expirationIntervalMonths`}
                            type="number"
                            step="1"
                            className={`w-full rounded-lg border px-3 py-1.5 text-sm tabular-nums ${fieldBorder(fe.errors[`rows.${i}.expirationIntervalMonths`])}`}
                            value={r.expirationIntervalMonths}
                            onChange={(e) => {
                              fe.clearField(`rows.${i}.expirationIntervalMonths`);
                              updateRow(i, { expirationIntervalMonths: e.target.value });
                            }}
                          />
                        </label>
                        <FieldError msg={fe.errors[`rows.${i}.expirationIntervalMonths`]} />
                      </div>
                    )}

                    <div>
                      <label htmlFor={`fs-rows-${i}-glCodeId`} className="block text-xs font-medium text-slate-600 mb-1">
                        GL code *{r.glCodeHint ? ` (sheet: ${r.glCodeHint})` : ""}
                      </label>
                      <GLCodeSelect
                        id={`fs-rows-${i}-glCodeId`}
                        codes={glCodes}
                        value={r.glCodeId}
                        onChange={(id) => {
                          fe.clearField(`rows.${i}.glCodeId`);
                          updateRow(i, { glCodeId: id });
                        }}
                        onCreate={onCreateGLCode}
                        error={fe.errors[`rows.${i}.glCodeId`]}
                      />
                      <FieldError msg={fe.errors[`rows.${i}.glCodeId`]} />
                    </div>

                    <div>
                      <label className="block">
                        <span className="block text-xs font-medium text-slate-600 mb-1">Location mode *</span>
                        {isMooringLocked ? (
                          <input
                            id={`fs-rows-${i}-spatialMode`}
                            readOnly
                            value="Built-in mooring (harbor map)"
                            className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm text-slate-600"
                          />
                        ) : (
                          <select
                            id={`fs-rows-${i}-spatialMode`}
                            className={`w-full rounded-lg border px-3 py-1.5 text-sm ${fieldBorder(fe.errors[`rows.${i}.spatialMode`])}`}
                            value={r.spatialMode}
                            onChange={(e) => {
                              fe.clearField(`rows.${i}.spatialMode`);
                              fe.clearField(`rows.${i}.inventoryRootId`);
                              updateRow(i, {
                                spatialMode: e.target.value as SpatialMode,
                                inventoryRootId: e.target.value === "inventory" ? r.inventoryRootId : "",
                              });
                            }}
                          >
                            {SPATIAL_MODES.map(([val, lbl]) => (
                              <option key={val} value={val}>
                                {lbl}
                              </option>
                            ))}
                          </select>
                        )}
                      </label>
                      <FieldError msg={fe.errors[`rows.${i}.spatialMode`]} />
                    </div>

                    {r.spatialMode === "inventory" && (
                      <div>
                        <label className="block">
                          <span className="block text-xs font-medium text-slate-600 mb-1">Inventory location *</span>
                          <select
                            id={`fs-rows-${i}-inventoryRootId`}
                            className={`w-full rounded-lg border px-3 py-1.5 text-sm ${fieldBorder(fe.errors[`rows.${i}.inventoryRootId`])}`}
                            value={r.inventoryRootId}
                            onChange={(e) => {
                              fe.clearField(`rows.${i}.inventoryRootId`);
                              updateRow(i, { inventoryRootId: e.target.value });
                            }}
                          >
                            <option value="">
                              {rootsLoaded ? "Choose a location…" : "Loading locations…"}
                            </option>
                            {roots.map((root) => (
                              <option key={root.id} value={root.id}>
                                {root.name}
                              </option>
                            ))}
                          </select>
                        </label>
                        <FieldError msg={fe.errors[`rows.${i}.inventoryRootId`]} />
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
                    <label className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={r.requiresVessel || r.pricingMode === "per_foot" || r.spatialMode === "mooring"}
                        disabled={r.pricingMode === "per_foot" || r.spatialMode === "mooring"}
                        onChange={(e) => updateRow(i, { requiresVessel: e.target.checked })}
                      />
                      Requires a vessel
                    </label>
                    <label className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={r.active}
                        onChange={(e) => updateRow(i, { active: e.target.checked })}
                      />
                      Active
                    </label>
                  </div>

                  <div
                    id={`fs-rows-${i}-requiredFields`}
                    tabIndex={-1}
                    className={`border-t pt-2 space-y-2 ${fe.errors[`rows.${i}.requiredFields`] ? "border-red-300" : "border-slate-100"}`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-slate-600">Required applicant fields</span>
                      <button
                        type="button"
                        onClick={() => {
                          fe.clearField(`rows.${i}.requiredFields`);
                          updateRow(i, {
                            requiredFields: [
                              ...r.requiredFields,
                              { label: "", type: "text", requirement: "required_to_submit", options: [] },
                            ],
                          });
                        }}
                        className="text-xs text-slate-700 hover:underline"
                      >
                        + Add field
                      </button>
                    </div>
                    <FieldError msg={fe.errors[`rows.${i}.requiredFields`]} />
                    {r.requiredFields.length > 0 && (
                      <div className="space-y-1.5">
                        {r.requiredFields.map((f, fi) => (
                          <div key={fi} className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <input
                                aria-label={`Row ${i + 1} field ${fi + 1} label`}
                                placeholder="Field label"
                                className="flex-1 min-w-0 rounded-sm border border-slate-300 px-2 py-1 text-xs"
                                value={f.label}
                                onChange={(e) => {
                                  fe.clearField(`rows.${i}.requiredFields`);
                                  const next = r.requiredFields.map((item, idx) =>
                                    idx === fi ? { ...item, label: e.target.value } : item,
                                  );
                                  updateRow(i, { requiredFields: next });
                                }}
                              />
                              <select
                                aria-label={`Row ${i + 1} field ${fi + 1} type`}
                                className="rounded-sm border border-slate-300 px-2 py-1 text-xs"
                                value={f.type}
                                onChange={(e) => {
                                  fe.clearField(`rows.${i}.requiredFields`);
                                  const nextType = e.target.value as FieldType;
                                  const next = r.requiredFields.map((item, idx) =>
                                    idx === fi ? { ...item, type: nextType } : item,
                                  );
                                  updateRow(i, { requiredFields: next });
                                }}
                              >
                                {FIELD_TYPES.map((t) => (
                                  <option key={t} value={t}>
                                    {t}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                onClick={() => {
                                  fe.clearField(`rows.${i}.requiredFields`);
                                  updateRow(i, {
                                    requiredFields: r.requiredFields.filter((_, idx) => idx !== fi),
                                  });
                                }}
                                className="text-xs text-red-600 hover:underline"
                              >
                                Remove field
                              </button>
                            </div>
                            {f.type === "select" && (
                              <input
                                aria-label={`Row ${i + 1} field ${fi + 1} options`}
                                placeholder="Options (comma-separated)"
                                className="w-full rounded-sm border border-slate-300 px-2 py-1 text-xs"
                                value={(f.options ?? []).join(",")}
                                onChange={(e) => {
                                  fe.clearField(`rows.${i}.requiredFields`);
                                  const next = r.requiredFields.map((item, idx) =>
                                    idx === fi ? { ...item, options: e.target.value.split(",") } : item,
                                  );
                                  updateRow(i, { requiredFields: next });
                                }}
                              />
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {r.action === "update" && (
                    <div className="rounded-md border border-amber-200 bg-amber-50 p-2.5">
                      <label className="flex items-center gap-2 text-xs font-medium text-amber-900">
                        <input
                          id={`fs-rows-${i}-updateConfirmed`}
                          type="checkbox"
                          checked={r.updateConfirmed}
                          onChange={(e) => {
                            fe.clearField(`rows.${i}.updateConfirmed`);
                            updateRow(i, { updateConfirmed: e.target.checked });
                          }}
                        />
                        Confirm updating existing permit type "{r.matchedPermitTypeName ?? r.name}"
                      </label>
                      <FieldError msg={fe.errors[`rows.${i}.updateConfirmed`]} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200">
            <Button type={embedded ? "button" : "submit"} onClick={embedded ? () => void commitImport() : undefined} disabled={committing}>
              {committing ? "Importing…" : `Import ${rows.length} permit ${rows.length === 1 ? "type" : "types"}`}
            </Button>
            <Button type="button" variant="secondary" onClick={onClose} disabled={committing}>
              Cancel
            </Button>
          </div>
        </FormShell>
      )}
    </section>
  );
}
