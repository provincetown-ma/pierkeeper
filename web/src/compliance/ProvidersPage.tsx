import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverField, serverMessage } from "../lib/apiCall";
import { useFormErrors, FieldError } from "../lib/formErrors";
import { PageShell } from "../ui/PageShell";
import { TextField } from "../ui/TextField";
import { Button } from "../ui/Button";
import {
  ComplianceStatusBadge,
  formatDay,
  oneYearAfter,
  selectClass,
  tidelineCalloutActionClass,
  tidelineCardClass,
  tidelineCheckboxClass,
  tidelineLabelClass,
  tidelineLinkClass,
  tidelinePrimaryButtonClass,
  tidelineSecondaryButtonClass,
  tidelineSurfaceClass,
  todayInMassachusetts,
} from "./shared";

type Provider = components["schemas"]["ComplianceProvider"];
type ProviderInput = components["schemas"]["ComplianceProviderInput"];

// Providers (#266, #548, 201 CMR 17.03(2)(f)): each service that receives personal information,
// what it receives, its security terms, and the open actions. Reviewed once a year.
export default function ProvidersPage() {
  usePageTitle("Providers");
  const [rows, setRows] = useState<Provider[] | null>(null);
  const [editing, setEditing] = useState<string | null>(null); // a provider id, or "new"

  const load = useCallback(async () => {
    const { data } = await api.GET("/admin/compliance/providers");
    setRows(data ?? []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const done = (saved: boolean) => {
    setEditing(null);
    if (saved) void load();
  };

  return (
    <PageShell
      title="Providers"
      subtitle="Each company that receives personal information for us. The law asks us to choose capable providers and to require security by contract."
      maxWidth="max-w-4xl"
    >
      <div className={tidelineSurfaceClass}>
        {editing === "new" ? (
          <ProviderForm onDone={done} />
        ) : (
          <div className="mb-4">
            <Button className={tidelinePrimaryButtonClass} onClick={() => setEditing("new")}>Add a provider</Button>
          </div>
        )}
        <ul className="space-y-4">
          {rows === null && <li className={`${tidelineCardClass} px-4 py-3 text-sm text-tideline-muted`}>Loading…</li>}
          {rows?.map((p) => (
            <li key={p.id} className={`${tidelineCardClass} p-5 text-sm`}>
              {editing === p.id ? (
                <ProviderForm provider={p} onDone={done} />
              ) : (
                <>
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-base font-semibold text-tideline-abyss">{p.name}</h2>
                    <div className="flex flex-wrap items-center gap-2">
                      <ComplianceStatusBadge
                        label={p.termsAccepted ? "Terms in place" : "Action needed"}
                        tone={p.termsAccepted ? "ok" : "action"}
                      />
                      <Button size="sm" variant="secondary" className={tidelineSecondaryButtonClass} onClick={() => setEditing(p.id)}>
                        Edit <span className="sr-only">{p.name}</span>
                      </Button>
                    </div>
                  </div>
                  {p.actions && (
                    <p className={`mb-3 ${tidelineCalloutActionClass}`}><strong>To do:</strong> {p.actions}</p>
                  )}
                  <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[10rem_1fr]">
                    {([["What it does", p.purpose], ["Data it receives", p.dataShared], ["Certifications", p.certifications],
                      ["Security terms", p.termsNotes], ["Incident notice", p.incidentTerms]] as const).map(([label, value]) =>
                      value ? (
                        <div key={label} className="contents">
                          <dt className="font-medium text-tideline-slate">{label}</dt>
                          <dd className="min-w-0 wrap-break-word text-tideline-abyss">{value}</dd>
                        </div>
                      ) : null)}
                    <dt className="font-medium text-tideline-slate">Reviewed</dt>
                    <dd className="tideline-mono tideline-tabular text-tideline-abyss">
                      {p.reviewedOn ? formatDay(p.reviewedOn) : "Not yet"}
                      {p.nextReviewOn ? ` · next review by ${formatDay(p.nextReviewOn)}` : ""}
                    </dd>
                  </dl>
                  {p.links.length > 0 && (
                    <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1">
                      {p.links.map((l) => (
                        <li key={l.url}><a className={tidelineLinkClass} href={l.url} target="_blank" rel="noreferrer">{l.label}</a></li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </li>
          ))}
          {rows?.length === 0 && <li className={`${tidelineCardClass} px-4 py-3 text-sm text-tideline-muted`}>No providers yet.</li>}
        </ul>
      </div>
    </PageShell>
  );
}

function ProviderForm({ provider, onDone }: { provider?: Provider; onDone: (saved: boolean) => void }) {
  const flash = useFlash();
  const fe = useFormErrors();
  const today = todayInMassachusetts();
  const [form, setForm] = useState<ProviderInput>(() => ({
    name: provider?.name ?? "", purpose: provider?.purpose ?? "", dataShared: provider?.dataShared ?? "",
    certifications: provider?.certifications ?? "", termsAccepted: provider?.termsAccepted ?? false,
    termsNotes: provider?.termsNotes ?? "", incidentTerms: provider?.incidentTerms ?? "", actions: provider?.actions ?? "",
    links: provider?.links ?? [],
    // Saving a provider is a review: today, and the next one a year later.
    reviewedOn: today, nextReviewOn: oneYearAfter(today),
  }));
  const [busy, setBusy] = useState(false);
  const set = (k: keyof ProviderInput) => (e: { target: { value: string } }) => {
    fe.clearField(k);
    setForm({ ...form, [k]: e.target.value });
  };
  const area = (k: keyof ProviderInput, label: string) => (
    <label className="mb-4 block">
      <span className={tidelineLabelClass}>{label}</span>
      <textarea rows={2} maxLength={5000} className={selectClass} value={String(form[k] ?? "")} onChange={set(k)} />
      <FieldError msg={fe.errors[k]} />
    </label>
  );

  async function submit(e: FormEvent) {
    e.preventDefault();
    fe.clearAll();
    if (!provider && !form.name.trim()) {
      fe.setFieldError("name", "Enter the provider's name.");
      return;
    }
    const body = { ...form, links: form.links.filter((l) => l.label.trim() || l.url.trim()) };
    setBusy(true);
    await apiCall(
      () => provider
        ? api.PUT("/admin/compliance/providers/{id}", { params: { path: { id: provider.id } }, body })
        : api.POST("/admin/compliance/providers", { body }),
      {
        flash,
        success: provider ? `${provider.name} saved.` : "Provider added.",
        onSuccess: () => onDone(true),
        onError: (_status, err) => {
          const field = serverField(err);
          if (field) fe.setFieldError(field, serverMessage(err) ?? "Check this field.");
          return false;
        },
      },
    );
    setBusy(false);
  }

  return (
    <form onSubmit={submit} aria-label={provider ? `Edit ${provider.name}` : "Add a provider"} className={provider ? "" : `mb-6 ${tidelineCardClass} p-5`}>
      {provider ? <h2 className="mb-3 text-base font-semibold text-tideline-abyss">{provider.name}</h2> : (
        <TextField label="Name" maxLength={100} value={form.name} onChange={set("name")} error={fe.errors.name} />
      )}
      {area("purpose", "What it does for us")}
      {area("dataShared", "Data it receives")}
      {area("certifications", "Certifications and reports")}
      <label className="mb-2 flex items-start gap-2 text-sm text-tideline-abyss">
        <input type="checkbox" className={tidelineCheckboxClass} checked={form.termsAccepted} onChange={(e) => setForm({ ...form, termsAccepted: e.target.checked })} />
        The security terms are in place (signed, or part of the provider's terms)
      </label>
      {area("termsNotes", "Security terms: what they say")}
      {area("incidentTerms", "Incident notice")}
      {area("actions", "Open actions (empty when there is none)")}
      <fieldset className="mb-4">
        <legend className={tidelineLabelClass}>Links</legend>
        {form.links.map((l, i) => (
          <div key={i} className="mb-2 flex flex-col gap-2 sm:flex-row">
            <input aria-label={`Link ${i + 1} label`} className={`${selectClass} sm:w-40`} value={l.label} maxLength={60}
              onChange={(e) => setForm({ ...form, links: form.links.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} />
            <input aria-label={`Link ${i + 1} address`} className={`${selectClass} tideline-mono`} value={l.url} placeholder="https://"
              onChange={(e) => setForm({ ...form, links: form.links.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)) })} />
            <Button type="button" size="sm" variant="secondary" className={tidelineSecondaryButtonClass}
              onClick={() => setForm({ ...form, links: form.links.filter((_, j) => j !== i) })}>
              Remove <span className="sr-only">link {i + 1}</span>
            </Button>
          </div>
        ))}
        <Button type="button" size="sm" variant="secondary" className={tidelineSecondaryButtonClass}
          onClick={() => setForm({ ...form, links: [...form.links, { label: "", url: "" }] })}>
          Add a link
        </Button>
        <FieldError msg={fe.errors.links} />
      </fieldset>
      <div className="grid gap-x-4 sm:grid-cols-2">
        <TextField label="Reviewed on" type="date" max={today} value={form.reviewedOn ?? ""} onChange={set("reviewedOn")} error={fe.errors.reviewedOn} />
        <TextField label="Next review" type="date" value={form.nextReviewOn ?? ""} onChange={set("nextReviewOn")} error={fe.errors.nextReviewOn} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button className={tidelinePrimaryButtonClass} disabled={busy}>{busy ? "Saving…" : provider ? "Record the review" : "Add the provider"}</Button>
        <Button type="button" variant="secondary" className={tidelineSecondaryButtonClass} onClick={() => onDone(false)}>Cancel</Button>
      </div>
    </form>
  );
}
