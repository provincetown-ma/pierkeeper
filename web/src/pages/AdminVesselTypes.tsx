import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { Link, useNavigate } from "react-router";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { useFormErrors, fieldBorder, FieldError } from "../lib/formErrors";
import { slugify } from "../lib/slugify";
import { useChangeTracker } from "../lib/useChangeTracker";
import { PageShell } from "../ui/PageShell";
import { RowLink } from "../ui/RowLink";
import { TextField } from "../ui/TextField";
import { Button } from "../ui/Button";
import { useListDetail } from "../lib/useListDetail";
import { DocumentConfigEditor } from "../ui/DocumentConfigEditor";
import type { DocumentConfig } from "../ui/DocumentField";

type AdminVesselType = components["schemas"]["AdminVesselType"];
type AdminVesselTypeCatalog = components["schemas"]["AdminVesselTypeCatalog"];
type BuiltInVesselField = components["schemas"]["BuiltInVesselField"];
type VesselTypeInput = components["schemas"]["VesselTypeInput"];

type FieldType = "text" | "number" | "date" | "select" | "boolean" | "document";
type ShowMode = "always" | "commercial";
type Requirement = "optional" | "required_to_submit" | "required_to_approve";
type InsuranceShow = "never" | "always" | "commercial";
// The type-level insurance-policy requirement — a SEPARATE enum from the field requirement.
type InsuranceRequirement = "optional" | "required" | "required_if_commercial";

const FIELD_TYPES: FieldType[] = ["text", "number", "date", "select", "boolean", "document"];
const SHOW_OPTIONS: [ShowMode, string][] = [
  ["always", "Always"],
  ["commercial", "When commercial"],
];
const REQUIREMENT_OPTIONS: [Requirement, string][] = [
  ["optional", "Optional"],
  ["required_to_submit", "Required to submit"],
  ["required_to_approve", "Required to approve"],
];
const INSURANCE_SHOW_OPTIONS: [InsuranceShow, string][] = [
  ["never", "Never"],
  ["always", "Always"],
  ["commercial", "When commercial"],
];

// One field row in the editor. `options` is a CSV string for the input; built-in
// fields carry catalog-fixed label/type (read-only in the UI).
type EditorField = {
  key: string;
  label: string;
  type: FieldType;
  show: ShowMode;
  requirement: Requirement;
  options: string; // CSV
  config?: Record<string, unknown>;
  builtIn: boolean;
};

type Draft = {
  id: string | null;
  name: string;
  slug: string;
  slugTouched: boolean;
  active: boolean;
  builtIn: boolean;
  insuranceShow: InsuranceShow;
  insuranceRequired: InsuranceRequirement;
  fields: EditorField[];
};

const splitCSV = (s: string): string[] => s.split(",").map((o) => o.trim()).filter(Boolean);

function blankDraft(): Draft {
  return {
    id: null,
    name: "",
    slug: "",
    slugTouched: false,
    active: true,
    builtIn: false,
    insuranceShow: "commercial",
    insuranceRequired: "required_if_commercial",
    fields: [],
  };
}

function toDraft(t: AdminVesselType): Draft {
  return {
    id: t.id,
    name: t.name,
    slug: t.slug,
    slugTouched: true,
    active: t.active,
    builtIn: t.builtIn,
    insuranceShow: t.insuranceShow,
    insuranceRequired: t.insuranceRequired,
    fields: t.fields.map((f) => ({
      key: f.key,
      label: f.label,
      type: f.type,
      show: f.show,
      requirement: f.requirement,
      options: (f.options ?? []).join(", "),
      config: f.config,
      builtIn: !!f.builtIn,
    })),
  };
}

export default function AdminVesselTypes() {
  const brand = useBrand();
  const { key: routeSlug, returnToList } = useListDetail("/console/vessel-types", "slug");
  const nav = useNavigate();
  const [list, setList] = useState<AdminVesselType[]>([]);
  const [builtInFields, setBuiltInFields] = useState<BuiltInVesselField[]>([]);
  const [listLoaded, setListLoaded] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [addBuiltInKey, setAddBuiltInKey] = useState("");
  const flash = useFlash();
  const fe = useFormErrors();
  usePageTitle(draft?.name || "Vessel types");

  const load = useCallback(async () => {
    const { data } = await api.GET("/admin/vessel-types");
    const cat = data as AdminVesselTypeCatalog | undefined;
    setList(cat?.types ?? []);
    setBuiltInFields(cat?.builtInFields ?? []);
    setListLoaded(true);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  // URL-driven selection: open the type named in /admin/vessel-types/:slug.
  // No slug → the builder stays closed unless the user clicks "New". Close it only when the
  // URL changes to the list (useChangeTracker): this effect also runs when the list loads.
  const slugChange = useChangeTracker(routeSlug);
  useEffect(() => {
    const slugChanged = slugChange();
    if (!routeSlug) {
      if (slugChanged) setDraft(null);
      return;
    }
    // Already showing the requested type — don't clobber in-progress edits.
    if (draft?.slug === routeSlug && draft.id) return;
    if (!listLoaded) return;
    const found = list.find((t) => t.slug === routeSlug);
    if (found) {
      fe.clearField("slug");
      setDraft(toDraft(found));
      return;
    }
    // Not in the loaded list — fetch by slug (covers stale lists / direct links).
    void api
      .GET("/admin/vessel-types/by-slug/{slug}", { params: { path: { slug: routeSlug } } })
      .then(({ data, response }) => {
        if (response.status === 200 && data) {
          fe.clearField("slug");
          setDraft(toDraft(data as AdminVesselType));
        } else {
          flash.error("That vessel type wasn't found.");
          setDraft(null);
        }
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeSlug, listLoaded, list]);

  const up = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));

  function setName(name: string) {
    setDraft((d) => {
      if (!d) return d;
      const next = { ...d, name };
      if (!d.id && !d.slugTouched && !d.builtIn) next.slug = slugify(name);
      return next;
    });
  }
  function setSlug(slug: string) {
    fe.clearField("slug");
    up({ slug, slugTouched: true });
  }

  function updField(i: number, patch: Partial<EditorField>) {
    if (!draft) return;
    up({ fields: draft.fields.map((f, j) => (j === i ? { ...f, ...patch } : f)) });
  }
  function removeField(i: number) {
    if (!draft) return;
    fe.clearPrefix("field.");
    up({ fields: draft.fields.filter((_, j) => j !== i) });
  }
  function moveField(i: number, dir: -1 | 1) {
    if (!draft) return;
    const j = i + dir;
    if (j < 0 || j >= draft.fields.length) return;
    fe.clearPrefix("field.");
    const f = [...draft.fields];
    [f[i], f[j]] = [f[j], f[i]];
    up({ fields: f });
  }
  function addBuiltInField() {
    if (!draft || !addBuiltInKey) return;
    const cf = builtInFields.find((b) => b.key === addBuiltInKey);
    if (!cf) return;
    fe.clearPrefix("field.");
    up({
      fields: [
        ...draft.fields,
        {
          key: cf.key,
          label: cf.label,
          type: cf.type,
          show: "always",
          requirement: "optional",
          options: (cf.options ?? []).join(", "),
          builtIn: true,
        },
      ],
    });
    setAddBuiltInKey("");
  }
  function addCustomField() {
    if (!draft) return;
    fe.clearPrefix("field.");
    up({
      fields: [
        ...draft.fields,
        { key: "", label: "", type: "text", show: "always", requirement: "optional", options: "", builtIn: false },
      ],
    });
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!draft) return;
    fe.clearAll();

    const errs: Record<string, string> = {};
    if (!draft.name.trim()) errs.name = "Name is required.";

    draft.fields.forEach((f, i) => {
      if (!f.builtIn) {
        if (!f.label.trim()) errs[`field.${i}.label`] = "Label is required.";
        if (f.type === "select" && splitCSV(f.options).length === 0) {
          errs[`field.${i}.options`] = "Add at least one option.";
        }
      }
    });

    const trimmedSlug = draft.slug.trim();
    if (!draft.builtIn && draft.slugTouched && trimmedSlug && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(trimmedSlug)) {
      errs.slug = "Use lowercase letters, numbers, and hyphens.";
    }

    if (Object.keys(errs).length > 0) {
      for (const [k, v] of Object.entries(errs)) fe.setFieldError(k, v);
      flash.error("Please fix the highlighted fields.");
      const order = ["name", "slug"];
      draft.fields.forEach((_, i) => order.push(`field.${i}.label`, `field.${i}.options`));
      const firstKey = order.find((k) => k in errs);
      const idFor = (k: string) =>
        k.startsWith("field.") ? `vt-${k.replace(/\./g, "-")}` : `vt-${k}`;
      if (firstKey) {
        const el = document.getElementById(idFor(firstKey));
        el?.scrollIntoView({ block: "center" });
        el?.focus();
      }
      return;
    }

    const body: VesselTypeInput = {
      name: draft.name.trim(),
      slug: draft.builtIn ? undefined : trimmedSlug || undefined,
      active: draft.active,
      insuranceShow: draft.insuranceShow,
      insuranceRequired: draft.insuranceRequired,
      fields: draft.fields.map((f) => ({
        key: f.key || undefined,
        label: f.builtIn ? undefined : f.label.trim(),
        type: f.type,
        show: f.show,
        requirement: f.requirement,
        options: f.type === "select" && !f.builtIn ? splitCSV(f.options) : undefined,
        config: f.type === "document" ? (f.config as NonNullable<VesselTypeInput["fields"]>[number]["config"]) : undefined,
        builtIn: f.builtIn,
      })),
    };

    await apiCall(
      () =>
        draft.id
          ? api.PUT("/admin/vessel-types/{id}", { params: { path: { id: draft.id } }, body })
          : api.POST("/admin/vessel-types", { body }),
      {
        flash,
        success: "Vessel type saved.",
        onSuccess: () => {
          // Close the editor here: a new type is saved from the list URL, so returning to
          // it changes nothing.
          void load();
          setDraft(null);
          returnToList();
        },
        onError: (status) => {
          if (status === 409) {
            fe.setFieldError("slug", "That link is already in use — pick another.");
            const el = document.getElementById("vt-slug");
            el?.scrollIntoView({ block: "center" });
            el?.focus();
            return true; // suppress the generic flash — shown as an inline slug error
          }
          return false;
        },
      },
    );
  }

  async function del(id: string, slug: string) {
    const { response } = await api.DELETE("/admin/vessel-types/{id}", { params: { path: { id } } });
    if (response.status === 204) {
      await load();
      if (draft?.slug === slug) returnToList();
    } else if (response.status === 409) {
      flash.error("This type is in use by a vessel and can't be deleted.");
    } else {
      flash.error("Couldn't delete that vessel type.");
    }
  }

  // Built-in fields available to add (not already on the draft).
  const availableBuiltIns = builtInFields.filter(
    (b) => !(draft?.fields ?? []).some((f) => f.key === b.key),
  );

  return (
    <PageShell
      title="Vessel types"
      subtitle="Configure the kinds of vessels customers register — which details you collect, what's required, and the insurance rules — per type."
      maxWidth="max-w-3xl"
    >
      {!draft && (
        <>
          <Button onClick={() => setDraft(blankDraft())} className="mb-4">
            New vessel type
          </Button>
          <ul className="divide-y rounded-xl border bg-white">
            {list.map((t) => (
              <RowLink
                key={t.id}
                to={`/console/vessel-types/${t.slug}`}
                actions={
                  !t.builtIn ? (
                    <button onClick={() => void del(t.id, t.slug)} className="text-sm text-red-600 hover:underline">
                      delete
                    </button>
                  ) : undefined
                }
              >
                <div>
                  <div className="font-medium text-slate-800">
                    {t.name}
                    <span className="ml-2 rounded-sm bg-slate-100 px-2 py-0.5 text-xs text-slate-500">
                      {t.builtIn ? "built-in" : "custom"}
                    </span>
                    {!t.active && (
                      <span className="ml-2 rounded-sm bg-slate-200 px-2 py-0.5 text-xs text-slate-500">inactive</span>
                    )}
                  </div>
                  <div className="text-xs text-slate-400">
                    {t.fields.length} field{t.fields.length === 1 ? "" : "s"} · {t.vesselCount} vessel
                    {t.vesselCount === 1 ? "" : "s"}
                  </div>
                </div>
              </RowLink>
            ))}
            {list.length === 0 && (
              <li className="px-4 py-3 text-slate-400 text-sm">No vessel types yet. Create one above.</li>
            )}
          </ul>
        </>
      )}

      {draft && (
        <form onSubmit={save} className="rounded-xl border bg-white p-5 space-y-5">
          <div className="text-sm mb-3">
            <Link to="/console/vessel-types" className="hover:underline" style={{ color: brand }}>
              Vessel types
            </Link>
            <span className="text-slate-400"> / </span>
            <span className="text-slate-500">{draft.name || "New vessel type"}</span>
          </div>
          <h2 className="font-semibold text-slate-700">{draft.id ? "Edit vessel type" : "New vessel type"}</h2>

          {/* identity */}
          <div className="grid grid-cols-2 gap-4">
            <div className="col-span-2">
              <TextField
                label="Name"
                id="vt-name"
                required
                value={draft.name}
                onChange={(e) => {
                  fe.clearField("name");
                  setName(e.target.value);
                }}
                placeholder="Powerboat"
                error={fe.errors.name}
              />
            </div>
            <label className="block col-span-2">
              <span className="block text-sm text-slate-600 mb-1">Link / slug</span>
              <input
                id="vt-slug"
                className={`w-full rounded-lg border px-3 py-2 ${fieldBorder(fe.errors.slug)} ${draft.builtIn ? "bg-slate-100 text-slate-500" : ""}`}
                value={draft.slug}
                onChange={(e) => setSlug(e.target.value)}
                placeholder="powerboat"
                disabled={draft.builtIn}
                readOnly={draft.builtIn}
              />
              {fe.errors.slug ? (
                <FieldError msg={fe.errors.slug} />
              ) : (
                draft.builtIn && (
                  <span className="block text-xs text-slate-400 mt-1">Built-in types have a fixed link.</span>
                )
              )}
            </label>
            {/* New types are always created active (server hardcodes it); the Active
                toggle only applies when editing an existing type. */}
            {draft.id && (
              <label className="flex items-center gap-2 text-sm text-slate-600">
                <input type="checkbox" checked={draft.active} onChange={(e) => up({ active: e.target.checked })} /> Active
              </label>
            )}
          </div>

          {/* insurance */}
          <div className="border-t pt-4 grid grid-cols-2 gap-4">
            <span className="font-medium text-slate-700 col-span-2">Insurance</span>
            <label className="block">
              <span className="block text-sm text-slate-600 mb-1">Insurance shown</span>
              <select
                id="vt-insuranceShow"
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
                value={draft.insuranceShow}
                onChange={(e) => up({ insuranceShow: e.target.value as InsuranceShow })}
              >
                {INSURANCE_SHOW_OPTIONS.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="block text-sm text-slate-600 mb-1">Insurance required</span>
              <select
                id="vt-insuranceRequired"
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
                value={draft.insuranceRequired}
                onChange={(e) => up({ insuranceRequired: e.target.value as InsuranceRequirement })}
              >
                {REQUIREMENT_OPTIONS.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* fields */}
          <div className="border-t pt-4">
            <div className="flex items-center justify-between mb-2">
              <span className="font-medium text-slate-700">Information to collect</span>
            </div>
            <div className="space-y-2">
              {draft.fields.map((f, i) => (
                <div key={i} className="rounded-lg border border-slate-200 p-2 space-y-2">
                  <div className="flex flex-wrap gap-2 items-center">
                    {f.builtIn ? (
                      <span className="flex-1 min-w-0 truncate text-sm font-medium text-slate-700">
                        {f.label}
                        <span className="ml-2 rounded-sm bg-slate-100 px-1.5 py-0.5 text-xs text-slate-500">{f.type}</span>
                        <span className="ml-1 rounded-sm bg-slate-100 px-1.5 py-0.5 text-xs text-slate-400">built-in</span>
                      </span>
                    ) : (
                      <>
                        <input
                          id={`vt-field-${i}-label`}
                          className={`flex-1 min-w-0 rounded-sm border px-2 py-1 text-sm ${fieldBorder(fe.errors[`field.${i}.label`])}`}
                          placeholder="Field label (e.g. Sail number)"
                          value={f.label}
                          onChange={(e) => {
                            fe.clearField(`field.${i}.label`);
                            updField(i, { label: e.target.value });
                          }}
                        />
                        <select
                          aria-label="Field type"
                          className="rounded-sm border border-slate-300 px-2 py-1 text-sm"
                          value={f.type}
                          onChange={(e) => updField(i, { type: e.target.value as FieldType })}
                        >
                          {FIELD_TYPES.map((t) => (
                            <option key={t} value={t}>
                              {t}
                            </option>
                          ))}
                        </select>
                      </>
                    )}
                    <label className="flex items-center gap-1 text-xs text-slate-600">
                      Show
                      <select
                        id={`vt-field-${i}-show`}
                        aria-label="Show"
                        className="rounded-sm border border-slate-300 px-1 py-1 text-sm"
                        value={f.show}
                        onChange={(e) => updField(i, { show: e.target.value as ShowMode })}
                      >
                        {SHOW_OPTIONS.map(([v, l]) => (
                          <option key={v} value={v}>
                            {l}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="flex items-center gap-1 text-xs text-slate-600">
                      Required
                      <select
                        id={`vt-field-${i}-requirement`}
                        aria-label="Required"
                        className="rounded-sm border border-slate-300 px-1 py-1 text-sm"
                        value={f.requirement}
                        onChange={(e) => updField(i, { requirement: e.target.value as Requirement })}
                      >
                        {REQUIREMENT_OPTIONS.map(([v, l]) => (
                          <option key={v} value={v}>
                            {l}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button type="button" onClick={() => moveField(i, -1)} className="text-slate-400 hover:text-slate-600 px-1">
                      ↑
                    </button>
                    <button type="button" onClick={() => moveField(i, 1)} className="text-slate-400 hover:text-slate-600 px-1">
                      ↓
                    </button>
                    <button type="button" onClick={() => removeField(i)} className="text-red-600 text-xs hover:underline">
                      remove
                    </button>
                  </div>
                  <FieldError msg={fe.errors[`field.${i}.label`]} />
                  {!f.builtIn && f.type === "select" && (
                    <>
                      <input
                        id={`vt-field-${i}-options`}
                        className={`w-full rounded-sm border px-2 py-1 text-sm ${fieldBorder(fe.errors[`field.${i}.options`])}`}
                        placeholder="Options, comma-separated (e.g. Small, Medium, Large)"
                        value={f.options}
                        onChange={(e) => {
                          fe.clearField(`field.${i}.options`);
                          updField(i, { options: e.target.value });
                        }}
                      />
                      <FieldError msg={fe.errors[`field.${i}.options`]} />
                    </>
                  )}
                  {f.type === "document" && (
                    <DocumentConfigEditor config={f.config as DocumentConfig} onChange={(c) => updField(i, { config: c })} />
                  )}
                </div>
              ))}
              {draft.fields.length === 0 && (
                <p className="text-xs text-slate-400">No fields yet. Add a built-in or custom field below.</p>
              )}
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <select
                aria-label="Add built-in field"
                className="rounded-sm border border-slate-300 px-2 py-1 text-sm"
                value={addBuiltInKey}
                onChange={(e) => setAddBuiltInKey(e.target.value)}
              >
                <option value="">Add built-in field…</option>
                {availableBuiltIns.map((b) => (
                  <option key={b.key} value={b.key}>
                    {b.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={addBuiltInField}
                disabled={!addBuiltInKey}
                className="text-sm hover:underline disabled:text-slate-300 disabled:no-underline"
                style={{ color: addBuiltInKey ? brand : undefined }}
              >
                Add built-in
              </button>
              <span className="text-slate-300">·</span>
              <button type="button" onClick={addCustomField} className="text-sm hover:underline" style={{ color: brand }}>
                + add custom field
              </button>
            </div>
          </div>

          <div className="flex gap-2 pt-2 border-t">
            <Button type="submit">{draft.id ? "Save changes" : "Create vessel type"}</Button>
            <Button type="button" variant="secondary" onClick={() => nav("/console/vessel-types")}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </PageShell>
  );
}
