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
import { SaveButton } from "../ui/SaveButton";
import { formatDay, selectClass, todayInMassachusetts } from "./shared";

type List = components["schemas"]["ComplianceOffboardingList"];
type Rec = components["schemas"]["ComplianceOffboarding"];
type StepState = Rec["steps"][string];
type Step = List["steps"][number];

const STATES: { value: StepState; label: string }[] = [
  { value: "open", label: "Open" },
  { value: "done", label: "Done" },
  { value: "not_applicable", label: "Not applicable" },
];

// Offboarding (#266, 201 CMR 17.03(2)(e)): when a person leaves, remove their access
// everywhere and keep the record. Start it the same day.
export default function OffboardingPage() {
  usePageTitle("Offboarding");
  const [data, setData] = useState<List | null>(null);
  const [starting, setStarting] = useState(false);

  const load = useCallback(async () => {
    const { data } = await api.GET("/admin/compliance/offboarding");
    if (data) setData(data);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <PageShell
      title="Offboarding"
      subtitle="When someone leaves, remove their access everywhere, the same day. Mark each step done, or not applicable when they never had that access."
      maxWidth="max-w-3xl"
    >
      {starting ? (
        <StartForm onDone={(started) => { setStarting(false); if (started) void load(); }} />
      ) : (
        <div className="mb-4"><Button onClick={() => setStarting(true)}>Someone is leaving</Button></div>
      )}
      <ul className="space-y-4">
        {data?.records.map((r) => <Record key={r.id + (r.completedOn ?? "")} record={r} steps={data.steps} onSaved={() => void load()} />)}
        {data?.records.length === 0 && <li className="rounded-xl border bg-white px-4 py-3 text-sm text-slate-500">No one has left yet.</li>}
      </ul>
    </PageShell>
  );
}

function Record({ record, steps, onSaved }: { record: Rec; steps: Step[]; onSaved: () => void }) {
  const flash = useFlash();
  const [state, setState] = useState(record.steps);
  const [notes, setNotes] = useState(record.notes);
  const [busy, setBusy] = useState(false);
  const dirty = notes !== record.notes || steps.some((s) => state[s.key] !== record.steps[s.key]);
  const open = steps.filter((s) => (state[s.key] ?? "open") === "open").length;

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    await apiCall(() => api.PUT("/admin/compliance/offboarding/{id}", { params: { path: { id: record.id } }, body: { steps: state, notes } }), {
      flash,
      success: open === 0 ? `${record.personName}'s access removal is complete.` : "Saved.",
      onSuccess: onSaved,
    });
    setBusy(false);
  }

  return (
    <li className="rounded-xl border bg-white p-5 text-sm">
      <form onSubmit={save} aria-label={`Offboarding of ${record.personName}`}>
        <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-800">{record.personName}</h2>
            <div className="text-slate-500">
              {record.personEmail ? `${record.personEmail} · ` : ""}started {formatDay(record.startedOn)}
              {record.completedOn ? ` · complete ${formatDay(record.completedOn)}` : ""}
            </div>
          </div>
          <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${record.completedOn ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}>
            {record.completedOn ? "Complete" : `${open} step${open === 1 ? "" : "s"} open`}
          </span>
        </div>
        <ol className="mb-4 space-y-3">
          {steps.map((s, i) => (
            <li key={s.key}>
              <fieldset>
                <legend className="mb-1 text-slate-700">{i + 1}. {s.text}</legend>
                <div className="flex flex-wrap gap-4">
                  {STATES.map((opt) => (
                    <label key={opt.value} className="flex items-center gap-1 text-slate-600">
                      <input type="radio" name={`${record.id}-${s.key}`} value={opt.value} checked={(state[s.key] ?? "open") === opt.value}
                        onChange={() => setState({ ...state, [s.key]: opt.value })} />
                      {opt.label}
                    </label>
                  ))}
                </div>
              </fieldset>
            </li>
          ))}
        </ol>
        <label className="mb-4 block">
          <span className="mb-1 block font-medium text-slate-700">Notes: what was removed, and when</span>
          <textarea rows={3} maxLength={5000} className={selectClass} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
        <SaveButton dirty={dirty} busy={busy} />
      </form>
    </li>
  );
}

function StartForm({ onDone }: { onDone: (started: boolean) => void }) {
  const flash = useFlash();
  const fe = useFormErrors();
  const today = todayInMassachusetts();
  const [personName, setPersonName] = useState("");
  const [personEmail, setPersonEmail] = useState("");
  const [startedOn, setStartedOn] = useState(today);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    fe.clearAll();
    if (!personName.trim()) { fe.setFieldError("personName", "Enter the name of the person who leaves."); return; }
    setBusy(true);
    await apiCall(() => api.POST("/admin/compliance/offboarding", { body: { personName, personEmail, startedOn } }), {
      flash,
      success: "Started. Work through each step below.",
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
    <form onSubmit={submit} aria-label="Someone is leaving" className="mb-6 rounded-xl border bg-white p-5">
      <div className="grid gap-x-4 sm:grid-cols-2">
        <TextField label="Name" maxLength={100} value={personName} onChange={(e) => { fe.clearField("personName"); setPersonName(e.target.value); }} error={fe.errors.personName} />
        <TextField label="Email (optional)" type="email" maxLength={200} value={personEmail} onChange={(e) => setPersonEmail(e.target.value)} error={fe.errors.personEmail} />
        <TextField label="Leaves on" type="date" max={today} value={startedOn} onChange={(e) => setStartedOn(e.target.value)} error={fe.errors.startedOn} />
      </div>
      <FieldError msg={fe.errors.notes} />
      <div className="flex gap-2">
        <Button disabled={busy}>{busy ? "Saving…" : "Start the checklist"}</Button>
        <Button type="button" variant="secondary" onClick={() => onDone(false)}>Cancel</Button>
      </div>
    </form>
  );
}
