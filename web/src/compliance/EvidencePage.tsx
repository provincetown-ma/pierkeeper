import { useCallback, useEffect, useState, type FormEvent } from "react";
import { apiPath, apiUrl } from "../lib/appBase";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api, csrfToken_ } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { useFormErrors, FieldError } from "../lib/formErrors";
import { PageShell } from "../ui/PageShell";
import { TextField } from "../ui/TextField";
import { Button } from "../ui/Button";
import { REQUIREMENTS, formatDay, requirementLabel, selectClass, todayInMassachusetts } from "./shared";

type Evidence = components["schemas"]["ComplianceEvidence"];

// The evidence register (#266, docs/security/wisp.md "Evidence and review"): one entry per
// proof that a requirement is met, with an optional file. Super users only.
export default function EvidencePage() {
  usePageTitle("Evidence");
  const flash = useFlash();
  const [rows, setRows] = useState<Evidence[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data } = await api.GET("/admin/compliance/evidence");
    setRows(data ?? []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function remove(ev: Evidence) {
    await apiCall(() => api.DELETE("/admin/compliance/evidence/{id}", { params: { path: { id: ev.id } } }), {
      flash,
      success: "Evidence deleted.",
      onSuccess: () => void load(),
    });
    setConfirmDelete(null);
  }

  return (
    <PageShell
      title="Evidence"
      subtitle="The evidence register: the proof that each requirement is met. Keep files here, not in email or shared folders."
      maxWidth="max-w-4xl"
    >
      {adding ? (
        <AddEvidence onDone={(added) => { setAdding(false); if (added) void load(); }} />
      ) : (
        <div className="mb-4"><Button onClick={() => setAdding(true)}>Add evidence</Button></div>
      )}
      <ul className="divide-y rounded-xl border bg-white">
        {rows?.map((ev) => (
          <li key={ev.id} className="px-4 py-3 text-sm">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <div className="font-medium text-slate-800">{ev.title}</div>
                <div className="text-slate-600">{requirementLabel(ev.requirement)}</div>
                <div className="text-xs text-slate-500">
                  {formatDay(ev.recordedOn)} · {ev.recordedByEmail}
                  {ev.nextReviewOn ? ` · review again by ${formatDay(ev.nextReviewOn)}` : ""}
                </div>
                {ev.notes && <div className="mt-1 whitespace-pre-wrap text-slate-700">{ev.notes}</div>}
              </div>
              <div className="flex shrink-0 gap-2">
                {ev.hasFile && (
                  <a className="rounded-lg border px-2.5 py-1 text-slate-600 hover:bg-slate-50" target="_blank" rel="noreferrer"
                    href={apiPath(`/admin/compliance/evidence/${ev.id}/file`)}>
                    Open {ev.filename}
                  </a>
                )}
                {confirmDelete === ev.id ? (
                  <>
                    <Button size="sm" onClick={() => void remove(ev)}>Delete it</Button>
                    <Button size="sm" variant="secondary" onClick={() => setConfirmDelete(null)}>Cancel</Button>
                  </>
                ) : (
                  <Button size="sm" variant="secondary" onClick={() => setConfirmDelete(ev.id)}>Delete</Button>
                )}
              </div>
            </div>
          </li>
        ))}
        {rows?.length === 0 && <li className="px-4 py-3 text-sm text-slate-500">No evidence yet. Add the first entry above.</li>}
      </ul>
    </PageShell>
  );
}

function AddEvidence({ onDone }: { onDone: (added: boolean) => void }) {
  const flash = useFlash();
  const fe = useFormErrors();
  const today = todayInMassachusetts();
  const [requirement, setRequirement] = useState("");
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [recordedOn, setRecordedOn] = useState(today);
  const [nextReviewOn, setNextReviewOn] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    fe.clearAll();
    if (!requirement) { fe.setFieldError("requirement", "Choose the requirement this evidence is for."); return; }
    if (!title.trim()) { fe.setFieldError("title", "Enter a title."); return; }
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("requirement", requirement);
      fd.append("title", title);
      fd.append("notes", notes);
      fd.append("recordedOn", recordedOn);
      if (nextReviewOn) fd.append("nextReviewOn", nextReviewOn);
      if (file) fd.append("file", file);
      const res = await fetch(apiUrl("/admin/compliance/evidence"), {
        method: "POST", body: fd, credentials: "include", headers: { "X-CSRF-Token": await csrfToken_() },
      });
      if (res.ok) {
        flash.success("Evidence added.");
        onDone(true);
        return;
      }
      const body = (await res.json().catch(() => null)) as { message?: string; field?: string } | null;
      const message = body?.message ?? (res.status === 413 ? "The file is larger than 25 MB." : "The evidence could not be saved. Please try again.");
      if (body?.field) fe.setFieldError(body.field, message);
      flash.error(message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} aria-label="Add evidence" className="mb-6 rounded-xl border bg-white p-5">
      <label className="mb-4 block">
        <span className="mb-1 block text-sm font-medium text-slate-700">Requirement</span>
        <select id="evidence-requirement" className={selectClass} value={requirement} onChange={(e) => { fe.clearField("requirement"); setRequirement(e.target.value); }}>
          <option value="">Choose a requirement</option>
          {REQUIREMENTS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
        </select>
        <FieldError msg={fe.errors.requirement} />
      </label>
      <TextField label="Title" id="evidence-title" maxLength={200} value={title} placeholder="FileVault is on (Arel's MacBook)"
        onChange={(e) => { fe.clearField("title"); setTitle(e.target.value); }} error={fe.errors.title} />
      <label className="mb-4 block">
        <span className="mb-1 block text-sm font-medium text-slate-700">Notes (optional)</span>
        <textarea rows={3} maxLength={5000} className={selectClass} value={notes} onChange={(e) => setNotes(e.target.value)} />
        <FieldError msg={fe.errors.notes} />
      </label>
      <div className="grid gap-x-4 sm:grid-cols-2">
        <TextField label="Date of the evidence" type="date" max={today} required value={recordedOn}
          onChange={(e) => setRecordedOn(e.target.value)} error={fe.errors.recordedOn} />
        <TextField label="Review again by (optional)" type="date" value={nextReviewOn}
          onChange={(e) => setNextReviewOn(e.target.value)} error={fe.errors.nextReviewOn} />
      </div>
      <label className="mb-4 block">
        <span className="mb-1 block text-sm font-medium text-slate-700">File (optional): PDF, PNG, JPEG or text, at most 25 MB</span>
        <input type="file" accept="application/pdf,image/png,image/jpeg,text/plain" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        <FieldError msg={fe.errors.file} />
      </label>
      <div className="flex gap-2">
        <Button disabled={busy}>{busy ? "Saving…" : "Add the evidence"}</Button>
        <Button type="button" variant="secondary" onClick={() => onDone(false)}>Cancel</Button>
      </div>
    </form>
  );
}
