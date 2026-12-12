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
import { formatDay, selectClass, todayInMassachusetts } from "./shared";

type Incident = components["schemas"]["ComplianceIncident"];
type Kind = Incident["kind"];

const PROCEDURE = "https://github.com/Town-of-Provincetown/pierkeeper/blob/main/docs/security/incident-response.md";

// Incidents and drills (#266, 201 CMR 17.03(2)(j)): the record of each real incident and of
// the yearly practice drill (docs/security/incident-response.md).
export default function IncidentsPage() {
  usePageTitle("Incidents and drills");
  const [rows, setRows] = useState<Incident[] | null>(null);
  const [recording, setRecording] = useState<Kind | null>(null);

  const load = useCallback(async () => {
    const { data } = await api.GET("/admin/compliance/incidents");
    setRows(data ?? []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <PageShell
      title="Incidents and drills"
      subtitle="Record each real incident, and one practice drill a year. Follow the incident procedure in the repository."
      maxWidth="max-w-3xl"
    >
      <p className="mb-4 text-sm">
        <a className="text-sky-700 hover:underline" href={PROCEDURE} target="_blank" rel="noreferrer">Open the incident procedure</a>
      </p>
      {recording ? (
        <IncidentForm kind={recording} onDone={(saved) => { setRecording(null); if (saved) void load(); }} />
      ) : (
        <div className="mb-4 flex flex-wrap gap-2">
          <Button onClick={() => setRecording("drill")}>Record a drill</Button>
          <Button variant="secondary" onClick={() => setRecording("incident")}>Record a real incident</Button>
        </div>
      )}
      <ul className="space-y-4">
        {rows?.map((i) => (
          <li key={i.id} className="rounded-xl border bg-white p-5 text-sm">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-slate-800">{i.title}</h2>
              <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${i.kind === "drill" ? "bg-sky-100 text-sky-800" : "bg-red-100 text-red-800"}`}>
                {i.kind === "drill" ? "Drill" : "Incident"}
              </span>
            </div>
            <p className="mb-2 text-xs text-slate-500">
              {formatDay(i.occurredOn)} · recorded by {i.recordedByEmail}
              {i.kind === "incident" ? (i.personalInfoInvolved ? " · personal information involved" : " · no personal information involved") : ""}
            </p>
            <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[9rem_1fr]">
              {([["What happened", i.summary], ["Who took part", i.participants], ["Actions", i.actions], ["Notices", i.notices], ["Follow-up", i.followUp]] as const)
                .map(([label, value]) => value ? (
                  <div key={label} className="contents">
                    <dt className="font-medium text-slate-600">{label}</dt>
                    <dd className="whitespace-pre-wrap text-slate-800">{value}</dd>
                  </div>
                ) : null)}
            </dl>
          </li>
        ))}
        {rows?.length === 0 && <li className="rounded-xl border bg-white px-4 py-3 text-sm text-slate-500">Nothing recorded yet. A drill is due once a year.</li>}
      </ul>
    </PageShell>
  );
}

function IncidentForm({ kind, onDone }: { kind: Kind; onDone: (saved: boolean) => void }) {
  const flash = useFlash();
  const fe = useFormErrors();
  const today = todayInMassachusetts();
  const drill = kind === "drill";
  const [form, setForm] = useState({ title: "", occurredOn: today, summary: "", participants: "", actions: "", notices: "", followUp: "", personalInfoInvolved: false });
  const [busy, setBusy] = useState(false);
  const area = (k: "summary" | "participants" | "actions" | "notices" | "followUp", label: string) => (
    <label className="mb-4 block">
      <span className="mb-1 block text-sm font-medium text-slate-700">{label}</span>
      <textarea rows={2} maxLength={5000} className={selectClass} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
      <FieldError msg={fe.errors[k]} />
    </label>
  );

  async function submit(e: FormEvent) {
    e.preventDefault();
    fe.clearAll();
    if (!form.title.trim()) { fe.setFieldError("title", "Enter a short title."); return; }
    setBusy(true);
    await apiCall(() => api.POST("/admin/compliance/incidents", { body: { ...form, kind } }), {
      flash,
      success: drill ? "Drill recorded." : "Incident recorded.",
      onSuccess: () => onDone(true),
      onError: (_status, err) => {
        const field = serverField(err);
        if (field) fe.setFieldError(field, serverMessage(err) ?? "Check this field.");
        return false;
      },
    });
    setBusy(false);
  }

  return (
    <form onSubmit={submit} aria-label={drill ? "Record a drill" : "Record a real incident"} className="mb-6 rounded-xl border bg-white p-5">
      {drill && (
        <p className="mb-4 rounded-lg bg-sky-50 p-3 text-sm text-sky-900">
          Use a made-up case, for example "a laptop with a downloaded license scan is lost" or "a provider account is taken over". Walk through the procedure: who you call, what you check, what you write down.
        </p>
      )}
      <div className="grid gap-x-4 sm:grid-cols-2">
        <TextField label="Title" maxLength={200} value={form.title} onChange={(e) => { fe.clearField("title"); setForm({ ...form, title: e.target.value }); }} error={fe.errors.title} />
        <TextField label={drill ? "Date of the drill" : "Date it was found"} type="date" max={today} value={form.occurredOn}
          onChange={(e) => setForm({ ...form, occurredOn: e.target.value })} error={fe.errors.occurredOn} />
      </div>
      {area("summary", drill ? "The case you practiced" : "What happened")}
      {area("participants", "Who took part")}
      {area("actions", drill ? "What you did, and how long it took" : "What you did to contain it")}
      {!drill && (
        <>
          <label className="mb-2 flex items-start gap-2 text-sm text-slate-700">
            <input type="checkbox" className="mt-1" checked={form.personalInfoInvolved} onChange={(e) => setForm({ ...form, personalInfoInvolved: e.target.checked })} />
            Personal information may have been seen or taken
          </label>
          {form.personalInfoInvolved && (
            <p role="note" className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-900">
              Call counsel now. Massachusetts law (M.G.L. c. 93H, section 3) can require notices to the Attorney General, the Office of Consumer Affairs and Business Regulation and the affected residents, as soon as practicable and without unreasonable delay. Tell the affected municipality too. Record each notice below.
            </p>
          )}
          {area("notices", "Notices: who decided, who was told, and when")}
        </>
      )}
      {area("followUp", "Follow-up: what to fix, who, and by when")}
      <div className="flex gap-2">
        <Button disabled={busy}>{busy ? "Saving…" : drill ? "Record the drill" : "Record the incident"}</Button>
        <Button type="button" variant="secondary" onClick={() => onDone(false)}>Cancel</Button>
      </div>
    </form>
  );
}
