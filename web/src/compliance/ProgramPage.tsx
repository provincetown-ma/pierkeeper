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
import { formatDay, oneYearAfter, selectClass, todayInMassachusetts } from "./shared";

type Program = components["schemas"]["ComplianceProgram"];
type Form = {
  legalEntity: string; responsibleId: string; backupId: string; adoptedOn: string; nextReviewOn: string;
  legalConfirmedOn: string; legalConfirmedBy: string; legalNotes: string;
  backupContact: string; counselContact: string; municipalContacts: string;
};

const formOf = (p: Program): Form => ({
  legalEntity: p.legalEntity, responsibleId: p.responsibleId ?? "", backupId: p.backupId ?? "",
  adoptedOn: p.adoptedOn ?? "", nextReviewOn: p.nextReviewOn ?? "",
  legalConfirmedOn: p.legalConfirmedOn ?? "", legalConfirmedBy: p.legalConfirmedBy, legalNotes: p.legalNotes,
  backupContact: p.backupContact, counselContact: p.counselContact, municipalContacts: p.municipalContacts,
});

// The Program page (#266): who operates PierKeeper, who is responsible, the adoption, and
// the yearly review (201 CMR 17.03(2)(a) and (i)).
export default function ProgramPage() {
  usePageTitle("Security program");
  const flash = useFlash();
  const fe = useFormErrors();
  const [program, setProgram] = useState<Program | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [emailsBusy, setEmailsBusy] = useState(false);

  const show = useCallback((p: Program) => {
    setProgram(p);
    setForm(formOf(p));
  }, []);

  useEffect(() => {
    void api.GET("/admin/compliance/program").then(({ data }) => data && show(data));
  }, [show]);

  if (!program || !form) return <PageShell title="Security program"><p className="text-sm text-slate-500">Loading…</p></PageShell>;
  const dirty = JSON.stringify(form) !== JSON.stringify(formOf(program));
  const set = (k: keyof Form) => (e: { target: { value: string } }) => {
    fe.clearField(k);
    setForm({ ...form, [k]: e.target.value });
  };

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!form) return;
    fe.clearAll();
    setBusy(true);
    await apiCall(
      () => api.PUT("/admin/compliance/program", {
        body: {
          legalEntity: form.legalEntity,
          ...(form.responsibleId ? { responsibleId: form.responsibleId } : {}),
          ...(form.backupId ? { backupId: form.backupId } : {}),
          ...(form.adoptedOn ? { adoptedOn: form.adoptedOn } : {}),
          ...(form.nextReviewOn ? { nextReviewOn: form.nextReviewOn } : {}),
          ...(form.legalConfirmedOn ? { legalConfirmedOn: form.legalConfirmedOn } : {}),
          legalConfirmedBy: form.legalConfirmedBy, legalNotes: form.legalNotes,
          backupContact: form.backupContact, counselContact: form.counselContact, municipalContacts: form.municipalContacts,
        },
      }),
      {
        flash,
        success: "Program saved.",
        onSuccess: (p) => p && show(p),
        onError: (_status, body) => {
          const field = serverField(body);
          if (field) fe.setFieldError(field, serverMessage(body) ?? "Check this field.");
          return false;
        },
      },
    );
    setBusy(false);
  }

  // The switch of the compliance emails saves at once. It keeps the unsaved edits of the form.
  async function setEmails(enabled: boolean) {
    setEmailsBusy(true);
    await apiCall(() => api.PUT("/admin/compliance/emails", { body: { enabled } }), {
      flash,
      success: enabled ? "The compliance emails are on." : "The compliance emails are off.",
      onSuccess: (p) => p && setProgram(p),
    });
    setEmailsBusy(false);
  }

  const people = program.superUsers;
  return (
    <PageShell
      title="Security program"
      subtitle="The written information security program (201 CMR 17.00). The full text is docs/security/wisp.md in the repository."
      maxWidth="max-w-3xl"
    >
      <form onSubmit={save} className="mb-8 rounded-xl border bg-white p-5">
        <TextField label="Legal entity that operates PierKeeper" id="program-legalEntity" required maxLength={200}
          value={form.legalEntity} onChange={set("legalEntity")} error={fe.errors.legalEntity} />
        <div className="grid gap-x-4 sm:grid-cols-2">
          <label className="mb-4 block">
            <span className="mb-1 block text-sm font-medium text-slate-700">Responsible person</span>
            <select id="program-responsibleId" className={selectClass} value={form.responsibleId} onChange={set("responsibleId")}>
              <option value="">Choose a super user</option>
              {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <FieldError msg={fe.errors.responsibleId} />
          </label>
          <label className="mb-4 block">
            <span className="mb-1 block text-sm font-medium text-slate-700">Backup</span>
            <select id="program-backupId" className={selectClass} value={form.backupId} onChange={set("backupId")}>
              <option value="">Choose a super user</option>
              {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <FieldError msg={fe.errors.backupId} />
          </label>
          <TextField label="Adopted on" id="program-adoptedOn" type="date" max={todayInMassachusetts()}
            value={form.adoptedOn} onChange={set("adoptedOn")} error={fe.errors.adoptedOn} />
          <TextField label="Next review" id="program-nextReviewOn" type="date"
            value={form.nextReviewOn} onChange={set("nextReviewOn")} error={fe.errors.nextReviewOn} />
        </div>
        {program.adoptedOn && (
          <p className="mb-4 text-sm text-slate-600">
            Adopted on {formatDay(program.adoptedOn)}{program.adoptedBy ? ` by ${program.adoptedBy.name}` : ""}.
          </p>
        )}
        <p className="mb-4 text-xs text-slate-500">The responsible person and the backup must be super users. Add one on the Super users page.</p>

        <fieldset className="mb-4 border-t pt-4">
          <legend className="mb-2 text-sm font-semibold text-slate-700">Legal applicability</legend>
          <p className="mb-3 text-xs text-slate-500">A lawyer confirms that 201 CMR 17.00 applies to the company and which data it covers. Record it here.</p>
          <div className="grid gap-x-4 sm:grid-cols-2">
            <TextField label="Confirmed by (lawyer or firm)" id="program-legalConfirmedBy" maxLength={200}
              value={form.legalConfirmedBy} onChange={set("legalConfirmedBy")} error={fe.errors.legalConfirmedBy} />
            <TextField label="Confirmed on" id="program-legalConfirmedOn" type="date" max={todayInMassachusetts()}
              value={form.legalConfirmedOn} onChange={set("legalConfirmedOn")} error={fe.errors.legalConfirmedOn} />
          </div>
          <label className="mb-4 block">
            <span className="mb-1 block text-sm font-medium text-slate-700">What applies, and the data it covers</span>
            <textarea id="program-legalNotes" rows={2} maxLength={5000} className={selectClass} value={form.legalNotes} onChange={set("legalNotes")} />
            <FieldError msg={fe.errors.legalNotes} />
          </label>
        </fieldset>

        <fieldset className="mb-4 border-t pt-4">
          <legend className="mb-2 text-sm font-semibold text-slate-700">Incident contacts</legend>
          <p className="mb-3 text-xs text-slate-500">Who to call in an incident, and how. Super users only see this page.</p>
          {([["backupContact", "How to reach the backup (phone, email)"], ["counselContact", "The lawyer (name, phone, email)"],
            ["municipalContacts", "Each municipality's security contact"]] as const).map(([k, label]) => (
            <label key={k} className="mb-4 block">
              <span className="mb-1 block text-sm font-medium text-slate-700">{label}</span>
              <textarea id={`program-${k}`} rows={2} maxLength={5000} className={selectClass} value={form[k]} onChange={set(k)} />
              <FieldError msg={fe.errors[k]} />
            </label>
          ))}
        </fieldset>
        <SaveButton dirty={dirty} busy={busy} />
      </form>

      <section aria-labelledby="emails-heading" className="mb-8 rounded-xl border bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="emails-heading" className="font-semibold text-slate-700">Compliance emails</h2>
            <p className="mt-1 text-sm text-slate-700" role="status">
              {program.emailsEnabled ? "The compliance emails are on." : "The compliance emails are off."}
            </p>
          </div>
          <Button size="sm" variant={program.emailsEnabled ? "secondary" : "primary"} disabled={emailsBusy}
            onClick={() => void setEmails(!program.emailsEnabled)}>
            {program.emailsEnabled ? "Turn off the emails" : "Turn on the emails"}
          </Button>
        </div>
        <p className="mt-3 text-xs text-slate-500">
          These are the reminders of due items and the emails about new findings of the monitoring. They go to every
          super user. The Overview shows each item and each finding, with the emails on or off.
        </p>
      </section>

      <section aria-labelledby="reviews-heading">
        <div className="mb-3 flex items-center justify-between">
          <h2 id="reviews-heading" className="font-semibold text-slate-700">Reviews</h2>
          {!reviewOpen && <Button size="sm" onClick={() => setReviewOpen(true)}>Record a review</Button>}
        </div>
        {reviewOpen && (
          <ReviewForm program={program} onDone={(p) => { if (p) show(p); setReviewOpen(false); }} />
        )}
        <ul className="divide-y rounded-xl border bg-white">
          {program.reviews.map((r) => {
            const no = program.reviewQuestions.filter((q) => r.answers[q.key] === false);
            return (
              <li key={r.id} className="px-4 py-3 text-sm">
                <div className="font-medium text-slate-800">Reviewed on {formatDay(r.reviewedOn)} by {r.reviewerEmail}</div>
                <div className="text-slate-600">Next review: {formatDay(r.nextReviewOn)}</div>
                {no.length > 0 && <div className="text-amber-800">Open: {no.map((q) => q.text).join(" ")}</div>}
                {r.notes && <div className="mt-1 whitespace-pre-wrap text-slate-700">{r.notes}</div>}
              </li>
            );
          })}
          {program.reviews.length === 0 && <li className="px-4 py-3 text-sm text-slate-500">No review recorded yet.</li>}
        </ul>
      </section>
    </PageShell>
  );
}

function ReviewForm({ program, onDone }: { program: Program; onDone: (p?: Program) => void }) {
  const flash = useFlash();
  const fe = useFormErrors();
  const today = todayInMassachusetts();
  const [reviewedOn, setReviewedOn] = useState(today);
  const [nextReviewOn, setNextReviewOn] = useState(oneYearAfter(today));
  const [answers, setAnswers] = useState<Record<string, boolean>>({});
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    fe.clearAll();
    setBusy(true);
    const full = Object.fromEntries(program.reviewQuestions.map((q) => [q.key, answers[q.key] === true]));
    await apiCall(() => api.POST("/admin/compliance/reviews", { body: { reviewedOn, nextReviewOn, answers: full, notes } }), {
      flash,
      success: "Review recorded.",
      onSuccess: (p) => onDone(p),
      onError: (_status, body) => {
        const field = serverField(body);
        if (field) fe.setFieldError(field, serverMessage(body) ?? "Check this field.");
        return false;
      },
    });
    setBusy(false);
  }

  return (
    <form onSubmit={submit} aria-label="Record a review" className="mb-4 rounded-xl border bg-white p-5">
      <fieldset className="mb-4">
        <legend className="mb-2 text-sm font-medium text-slate-700">Tick each statement that is true today. Leave the others open.</legend>
        {program.reviewQuestions.map((q) => (
          <label key={q.key} className="mb-2 flex items-start gap-2 text-sm text-slate-700">
            <input type="checkbox" className="mt-1" checked={answers[q.key] === true}
              onChange={(e) => setAnswers({ ...answers, [q.key]: e.target.checked })} />
            {q.text}
          </label>
        ))}
      </fieldset>
      <label className="mb-4 block">
        <span className="mb-1 block text-sm font-medium text-slate-700">Notes: what changed, and what to fix</span>
        <textarea rows={3} maxLength={5000} className={selectClass} value={notes} onChange={(e) => setNotes(e.target.value)} />
        <FieldError msg={fe.errors.notes} />
      </label>
      <div className="grid gap-x-4 sm:grid-cols-2">
        <TextField label="Reviewed on" type="date" max={today} value={reviewedOn} onChange={(e) => setReviewedOn(e.target.value)} error={fe.errors.reviewedOn} required />
        <TextField label="Next review (at most one year later)" type="date" value={nextReviewOn} onChange={(e) => setNextReviewOn(e.target.value)} error={fe.errors.nextReviewOn} required />
      </div>
      <div className="flex gap-2">
        <Button disabled={busy}>{busy ? "Saving…" : "Save the review"}</Button>
        <Button type="button" variant="secondary" onClick={() => onDone()}>Cancel</Button>
      </div>
    </form>
  );
}
