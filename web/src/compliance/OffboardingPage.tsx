import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverField, serverMessage } from "../lib/apiCall";
import { useFormErrors, FieldError } from "../lib/formErrors";
import { useAutosave } from "../lib/useAutosave";
import { PageShell } from "../ui/PageShell";
import { TextField } from "../ui/TextField";
import { Button } from "../ui/Button";
import { SaveStatus } from "../ui/SaveStatus";
import {
  ComplianceStatusBadge,
  formatDay,
  selectClass,
  tidelineCardClass,
  tidelineLabelClass,
  tidelinePrimaryButtonClass,
  tidelineRadioClass,
  tidelineSecondaryButtonClass,
  tidelineSurfaceClass,
  todayInMassachusetts,
} from "./shared";

type List = components["schemas"]["ComplianceOffboardingList"];
type Rec = components["schemas"]["ComplianceOffboarding"];
type StepState = Rec["steps"][string];
type Step = List["steps"][number];

const STATES: { value: StepState; label: string }[] = [
  { value: "open", label: "Open" },
  { value: "done", label: "Done" },
  { value: "not_applicable", label: "Not applicable" },
];

// Offboarding (#266, #548, 201 CMR 17.03(2)(e)): when a person leaves, remove their access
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
      <div className={tidelineSurfaceClass}>
        {starting ? (
          <StartForm onDone={(started) => { setStarting(false); if (started) void load(); }} />
        ) : (
          <div className="mb-4">
            <Button className={tidelinePrimaryButtonClass} onClick={() => setStarting(true)}>Someone is leaving</Button>
          </div>
        )}
        <ul className="space-y-4">
          {!data && <li className={`${tidelineCardClass} px-4 py-3 text-sm text-tideline-muted`}>Loading…</li>}
          {data?.records.map((r) => (
            <Record
              key={r.id}
              record={r}
              steps={data.steps}
              onSaved={(updated) =>
                setData((prev) =>
                  prev ? { ...prev, records: prev.records.map((x) => (x.id === updated.id ? updated : x)) } : prev,
                )
              }
            />
          ))}
          {data?.records.length === 0 && <li className={`${tidelineCardClass} px-4 py-3 text-sm text-tideline-muted`}>No one has left yet.</li>}
        </ul>
      </div>
    </PageShell>
  );
}

function Record({ record, steps, onSaved }: { record: Rec; steps: Step[]; onSaved: (updated: Rec) => void }) {
  const [state, setState] = useState(record.steps);
  const [notes, setNotes] = useState(record.notes);
  const [notesError, setNotesError] = useState<string>();
  const draftRef = useRef({ steps: record.steps, notes: record.notes });
  const savedRef = useRef({ steps: record.steps, notes: record.notes });
  const open = steps.filter((s) => (state[s.key] ?? "open") === "open").length;

  const saveRecord = useCallback(async () => {
    const snap = draftRef.current;
    if (
      snap.notes === savedRef.current.notes &&
      steps.every((s) => (snap.steps[s.key] ?? "open") === (savedRef.current.steps[s.key] ?? "open"))
    ) {
      return { ok: true };
    }
    setNotesError(undefined);
    try {
      const res = await api.PUT("/admin/compliance/offboarding/{id}", {
        params: { path: { id: record.id } },
        body: { steps: snap.steps, notes: snap.notes },
      });
      if (!res.response.ok || !res.data) {
        const msg = serverMessage(res.error) ?? "Could not save offboarding.";
        if (serverField(res.error) === "notes") {
          setNotesError(msg);
          return { ok: false, error: "Could not save offboarding." };
        }
        return { ok: false, error: msg };
      }
      savedRef.current = { steps: res.data.steps, notes: res.data.notes };
      onSaved(res.data);
      return { ok: true };
    } catch {
      return { ok: false, error: "Could not save offboarding." };
    }
  }, [onSaved, record.id, steps]);

  const autosave = useAutosave({ save: saveRecord });

  return (
    <li className={`${tidelineCardClass} p-5 text-sm`}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void autosave.flush();
        }}
        aria-label={`Offboarding of ${record.personName}`}
      >
        <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-tideline-abyss">{record.personName}</h2>
            <div className="tideline-mono tideline-tabular text-xs text-tideline-muted">
              {record.personEmail ? `${record.personEmail} · ` : ""}started {formatDay(record.startedOn)}
              {record.completedOn ? ` · complete ${formatDay(record.completedOn)}` : ""}
            </div>
          </div>
          <ComplianceStatusBadge
            label={record.completedOn ? "Complete" : `${open} step${open === 1 ? "" : "s"} open`}
            tone={record.completedOn ? "ok" : "action"}
          />
        </div>
        <ol className="mb-4 space-y-3">
          {steps.map((s, i) => (
            <li key={s.key}>
              <fieldset>
                <legend className="mb-1 text-tideline-abyss">{i + 1}. {s.text}</legend>
                <div className="flex flex-wrap gap-4">
                  {STATES.map((opt) => (
                    <label key={opt.value} className="flex items-center gap-1.5 text-tideline-slate">
                      <input
                        type="radio"
                        name={`${record.id}-${s.key}`}
                        value={opt.value}
                        className={tidelineRadioClass}
                        checked={(state[s.key] ?? "open") === opt.value}
                        onChange={() => {
                          const nextSteps = { ...draftRef.current.steps, [s.key]: opt.value };
                          draftRef.current = { ...draftRef.current, steps: nextSteps };
                          setState(nextSteps);
                          void autosave.saveNow();
                        }}
                      />
                      {opt.label}
                    </label>
                  ))}
                </div>
              </fieldset>
            </li>
          ))}
        </ol>
        <label className="mb-3 block">
          <span className={tidelineLabelClass}>Notes: what was removed, and when</span>
          <textarea
            rows={3}
            maxLength={5000}
            className={selectClass}
            value={notes}
            onChange={(e) => {
              const val = e.target.value;
              setNotesError(undefined);
              draftRef.current = { ...draftRef.current, notes: val };
              setNotes(val);
              autosave.schedule();
            }}
            onBlur={() => void autosave.flush()}
          />
          <FieldError msg={notesError} />
        </label>
        <SaveStatus status={autosave.status} error={autosave.error} onRetry={() => void autosave.retry()} />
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
    <form onSubmit={submit} aria-label="Someone is leaving" className={`mb-6 ${tidelineCardClass} p-5`}>
      <div className="grid gap-x-4 sm:grid-cols-2">
        <TextField label="Name" maxLength={100} value={personName} onChange={(e) => { fe.clearField("personName"); setPersonName(e.target.value); }} error={fe.errors.personName} />
        <TextField label="Email (optional)" type="email" maxLength={200} value={personEmail} onChange={(e) => setPersonEmail(e.target.value)} error={fe.errors.personEmail} />
        <TextField label="Leaves on" type="date" max={today} value={startedOn} onChange={(e) => setStartedOn(e.target.value)} error={fe.errors.startedOn} />
      </div>
      <FieldError msg={fe.errors.notes} />
      <div className="flex flex-wrap gap-2">
        <Button className={tidelinePrimaryButtonClass} disabled={busy}>{busy ? "Saving…" : "Start the checklist"}</Button>
        <Button type="button" variant="secondary" className={tidelineSecondaryButtonClass} onClick={() => onDone(false)}>Cancel</Button>
      </div>
    </form>
  );
}
