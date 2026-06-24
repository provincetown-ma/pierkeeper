import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { useFormErrors, fieldBorder, FieldError } from "../lib/formErrors";
import { PageShell } from "../ui/PageShell";
import { Button } from "../ui/Button";
import { DocumentConfigEditor } from "../ui/DocumentConfigEditor";
import type { DocumentConfig } from "../ui/DocumentField";

type ProfileField = components["schemas"]["ProfileField"];
type ProfileSchema = components["schemas"]["ProfileSchema"];
type ProfileFieldInput = components["schemas"]["ProfileFieldInput"];

type FieldType = ProfileField["type"];
type Requirement = ProfileField["requirement"];

const FIELD_TYPES: FieldType[] = ["text", "number", "date", "select", "boolean", "address", "document"];
const REQUIREMENT_OPTIONS: [Requirement, string][] = [
  ["optional", "Optional"],
  ["required_to_submit", "Required to submit"],
  ["required_to_approve", "Required to approve"],
];

// One field row in the editor. `options` is a CSV string for the input; built-in fields
// carry catalog-fixed key/label/type (read-only in the UI). The profile schema has no
// per-type FK and no Show knob — only the Required requirement is editable.
type EditorField = {
  key: string;
  label: string;
  type: FieldType;
  requirement: Requirement;
  options: string; // CSV
  config?: Record<string, unknown>;
  builtIn: boolean;
};

const splitCSV = (s: string): string[] => s.split(",").map((o) => o.trim()).filter(Boolean);

function toEditor(f: ProfileField): EditorField {
  return {
    key: f.key,
    label: f.label,
    type: f.type,
    requirement: f.requirement,
    options: (f.options ?? []).join(", "),
    config: f.config,
    builtIn: f.builtIn,
  };
}

export default function AdminProfileFields() {
  usePageTitle("Applicant info");
  const brand = useBrand();
  const flash = useFlash();
  const fe = useFormErrors();

  const [fields, setFields] = useState<EditorField[]>([]);
  const [builtInMenu, setBuiltInMenu] = useState<ProfileField[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [addBuiltInKey, setAddBuiltInKey] = useState("");

  const load = useCallback(async () => {
    const { data, response } = await api.GET("/admin/profile-fields");
    if (!response.ok) {
      setLoadError(true);
      setLoaded(true);
      return;
    }
    const sch = data as ProfileSchema | undefined;
    setFields((sch?.fields ?? []).map(toEditor));
    setBuiltInMenu(sch?.builtInFields ?? []);
    setLoaded(true);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const updField = (i: number, patch: Partial<EditorField>) =>
    setFields((fs) => fs.map((f, j) => (j === i ? { ...f, ...patch } : f)));

  const removeField = (i: number) => {
    fe.clearPrefix("field.");
    setFields((fs) => fs.filter((_, j) => j !== i));
  };

  const moveField = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= fields.length) return;
    fe.clearPrefix("field.");
    setFields((fs) => {
      const next = [...fs];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  };

  const addBuiltInField = () => {
    if (!addBuiltInKey) return;
    const cf = builtInMenu.find((b) => b.key === addBuiltInKey);
    if (!cf) return;
    fe.clearPrefix("field.");
    setFields((fs) => [...fs, toEditor({ ...cf, requirement: "optional" })]);
    setAddBuiltInKey("");
  };

  const addCustomField = () => {
    fe.clearPrefix("field.");
    setFields((fs) => [
      ...fs,
      { key: "", label: "", type: "text", requirement: "optional", options: "", builtIn: false },
    ]);
  };

  async function save(e: FormEvent) {
    e.preventDefault();
    fe.clearAll();

    const errs: Record<string, string> = {};
    fields.forEach((f, i) => {
      if (!f.builtIn) {
        if (!f.label.trim()) errs[`field.${i}.label`] = "Label is required.";
        if (f.type === "select" && splitCSV(f.options).length === 0) {
          errs[`field.${i}.options`] = "Add at least one option.";
        }
      }
    });

    if (Object.keys(errs).length > 0) {
      for (const [k, v] of Object.entries(errs)) fe.setFieldError(k, v);
      flash.error("Please fix the highlighted fields.");
      const order: string[] = [];
      fields.forEach((_, i) => order.push(`field.${i}.label`, `field.${i}.options`));
      const firstKey = order.find((k) => k in errs);
      if (firstKey) {
        const el = document.getElementById(`pf-${firstKey.replace(/\./g, "-")}`);
        el?.scrollIntoView({ block: "center" });
        el?.focus();
      }
      return;
    }

    const body: { fields: ProfileFieldInput[] } = {
      fields: fields.map((f) => ({
        key: f.key,
        label: f.builtIn ? undefined : f.label.trim(),
        type: f.type,
        requirement: f.requirement,
        options: f.type === "select" && !f.builtIn ? splitCSV(f.options) : undefined,
        config: f.type === "document" ? (f.config as ProfileFieldInput["config"]) : undefined,
        builtIn: f.builtIn,
      })),
    };

    await apiCall(() => api.PUT("/admin/profile-fields", { body }), {
      flash,
      success: "Applicant info saved.",
      errors: { 400: "Please check the highlighted fields and try again." },
      onSuccess: () => void load(),
    });
  }

  // Built-in fields available to add (not already on the schema).
  const availableBuiltIns = builtInMenu.filter((b) => !fields.some((f) => f.key === b.key));

  return (
    <PageShell
      title="Applicant info"
      subtitle="Configure the contact and applicant details you collect from boaters — what's asked, and what's required — across all your permit applications."
      backLink={{ to: "/", label: "Back to map" }}
      maxWidth="max-w-3xl"
    >
      {!loaded ? (
        <p className="text-slate-400 text-sm">Loading…</p>
      ) : loadError ? (
        <p className="text-slate-400 text-sm">Couldn't load the applicant fields. Please try again.</p>
      ) : (
        <form onSubmit={save} className="rounded-xl border bg-white p-5 space-y-5">
          <div className="space-y-2">
            {fields.map((f, i) => (
              <div key={i} className="rounded-lg border border-slate-200 p-2 space-y-2">
                <div className="flex flex-wrap gap-2 items-center">
                  {f.builtIn ? (
                    <span className="flex-1 min-w-0 truncate text-sm font-medium text-slate-700">
                      {f.label}
                      <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-500">{f.type}</span>
                      <span className="ml-1 rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-400">built-in</span>
                    </span>
                  ) : (
                    <>
                      <input
                        id={`pf-field-${i}-label`}
                        className={`flex-1 min-w-0 rounded border px-2 py-1 text-sm ${fieldBorder(fe.errors[`field.${i}.label`])}`}
                        placeholder="Field label (e.g. Emergency contact)"
                        value={f.label}
                        onChange={(e) => {
                          fe.clearField(`field.${i}.label`);
                          updField(i, { label: e.target.value });
                        }}
                      />
                      <select
                        aria-label="Field type"
                        className="rounded border border-slate-300 px-2 py-1 text-sm"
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
                    Required
                    <select
                      id={`pf-field-${i}-requirement`}
                      aria-label="Required"
                      className="rounded border border-slate-300 px-1 py-1 text-sm"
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
                  {!f.builtIn && (
                    <button type="button" onClick={() => removeField(i)} className="text-red-600 text-xs hover:underline">
                      remove
                    </button>
                  )}
                </div>
                <FieldError msg={fe.errors[`field.${i}.label`]} />
                {!f.builtIn && f.type === "select" && (
                  <>
                    <input
                      id={`pf-field-${i}-options`}
                      className={`w-full rounded border px-2 py-1 text-sm ${fieldBorder(fe.errors[`field.${i}.options`])}`}
                      placeholder="Options, comma-separated (e.g. Resident, Non-resident)"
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
            {fields.length === 0 && (
              <p className="text-xs text-slate-400">No applicant fields yet. Add a built-in or custom field below.</p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Add built-in field"
              className="rounded border border-slate-300 px-2 py-1 text-sm"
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

          <div className="flex gap-2 pt-2 border-t">
            <Button type="submit">Save</Button>
          </div>
        </form>
      )}
    </PageShell>
  );
}
