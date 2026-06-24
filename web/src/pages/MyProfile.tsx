import { requiredAtSubmit } from "../lib/fieldRequirement";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { useFormErrors } from "../lib/formErrors";
import { PageShell } from "../ui/PageShell";
import { Button } from "../ui/Button";
import { DynamicField, type FieldKind } from "../ui/DynamicField";
import {
  isEmptyProfileValue,
  coerceProfileValues,
  serializeProfileValues,
} from "../lib/profile";

type ProfileField = components["schemas"]["ProfileField"];
type MyProfile = components["schemas"]["MyProfile"];

export default function MyProfile() {
  usePageTitle("My profile");
  const brand = useBrand();
  const flash = useFlash();
  const fe = useFormErrors();

  const [fields, setFields] = useState<ProfileField[]>([]);
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data, response } = await api.GET("/me/profile");
    if (!response.ok) {
      setLoadError(true);
      setLoaded(true);
      return;
    }
    const p = data as MyProfile | undefined;
    const flds = p?.fields ?? [];
    setFields(flds);
    setValues(coerceProfileValues(flds, (p?.values ?? {}) as Record<string, unknown>));
    setLoaded(true);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const setValue = (key: string, v: unknown) => {
    fe.clearField(`field.${key}`);
    setValues((s) => ({ ...s, [key]: v }));
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    fe.clearAll();

    const errs: Record<string, string> = {};
    for (const f of fields) {
      if (requiredAtSubmit(f.requirement) && isEmptyProfileValue(f.type, values[f.key])) {
        errs[`field.${f.key}`] = "This field is required.";
      }
    }
    if (Object.keys(errs).length > 0) {
      for (const [k, v] of Object.entries(errs)) fe.setFieldError(k, v);
      flash.error("Please fill in the required fields.");
      const firstKey = fields.map((f) => `field.${f.key}`).find((k) => k in errs);
      if (firstKey) {
        const el = document.getElementById(`profile-${firstKey.replace(/^field\./, "")}`);
        el?.scrollIntoView({ block: "center" });
        el?.focus();
      }
      return;
    }

    // Build the values payload: number fields → numbers, others pass through.
    const out = serializeProfileValues(fields, values);

    setBusy(true);
    await apiCall(() => api.PUT("/me/profile", { body: { values: out } }), {
      flash,
      success: "Profile saved.",
      errors: { 400: "Please check the required fields and try again." },
      onSuccess: (data) => {
        const p = data as MyProfile | undefined;
        if (p?.fields) setFields(p.fields);
      },
    });
    setBusy(false);
  }

  return (
    <PageShell
      title="My profile"
      subtitle="Manage the contact details your harbormaster keeps on file. These prefill your permit and mooring applications."
      backLink={{ to: "/", label: "Back to map" }}
    >
      {!loaded ? (
        <p className="text-slate-400 text-sm">Loading…</p>
      ) : loadError ? (
        <p className="text-slate-400 text-sm">Couldn't load your profile. Please try again.</p>
      ) : (
        <form onSubmit={submit} className="space-y-4 rounded-xl border bg-white p-5 text-sm">
          {fields.length === 0 ? (
            <p className="text-slate-400">No profile details are collected yet.</p>
          ) : (
            fields.map((f) => (
              <DynamicField
                key={f.key}
                field={{
                  key: f.key,
                  label: f.label,
                  type: f.type as FieldKind,
                  required: requiredAtSubmit(f.requirement),
                  options: f.options,
                }}
                value={values[f.key]}
                onChange={(v) => setValue(f.key, v)}
                error={fe.errors[`field.${f.key}`]}
                idPrefix="profile"
              />
            ))
          )}
          <div className="flex gap-2 pt-2">
            <Button type="submit" disabled={busy} style={{ background: brand }}>
              {busy ? "Saving…" : "Save"}
            </Button>
          </div>
        </form>
      )}
    </PageShell>
  );
}
