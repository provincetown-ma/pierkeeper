import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { apiPath, apiUrl } from "../lib/appBase";
import { usePageTitle } from "../usePageTitle";
import { api, csrfToken_ } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { useFormErrors, FieldError } from "../lib/formErrors";
import { PageShell } from "../ui/PageShell";
import { TextField } from "../ui/TextField";
import { Button } from "../ui/Button";
import {
  REQUIREMENTS,
  formatDay,
  requirementLabel,
  selectClass,
  tidelineCardClass,
  tidelineLabelClass,
  tidelinePrimaryButtonClass,
  tidelineSecondaryButtonClass,
  tidelineSurfaceClass,
  todayInMassachusetts,
} from "./shared";

type Evidence = components["schemas"]["ComplianceEvidence"];

// The evidence register (#266, #548, docs/security/wisp.md "Evidence and review"): one entry per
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
      <div className={tidelineSurfaceClass}>
        {adding ? (
          <AddEvidence onDone={(added) => { setAdding(false); if (added) void load(); }} onPartialSuccess={() => { void load(); }} />
        ) : (
          <div className="mb-4">
            <Button className={tidelinePrimaryButtonClass} onClick={() => setAdding(true)}>Add evidence</Button>
          </div>
        )}
        <ul className={`divide-y divide-tideline-line ${tidelineCardClass}`}>
          {rows === null && <li className="px-4 py-3 text-sm text-tideline-muted">Loading…</li>}
          {rows?.map((ev) => (
            <li key={ev.id} className="px-4 py-3 text-sm">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <div className="font-medium text-tideline-abyss">{ev.title}</div>
                  <div className="text-tideline-slate">{requirementLabel(ev.requirement)}</div>
                  <div className="tideline-mono tideline-tabular mt-0.5 text-xs text-tideline-muted">
                    {formatDay(ev.recordedOn)} · {ev.recordedByEmail}
                    {ev.nextReviewOn ? ` · review again by ${formatDay(ev.nextReviewOn)}` : ""}
                  </div>
                  {ev.notes && <div className="mt-1 whitespace-pre-wrap text-tideline-slate">{ev.notes}</div>}
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  {ev.hasFile && (
                    <a
                      className="tideline-mono inline-flex items-center rounded-lg border border-tideline-line bg-tideline-paper px-2.5 py-1 text-xs font-medium text-tideline-abyss hover:bg-tideline-fog"
                      target="_blank"
                      rel="noreferrer"
                      href={apiPath(`/admin/compliance/evidence/${ev.id}/file`)}
                    >
                      Open {ev.filename}
                    </a>
                  )}
                  {confirmDelete === ev.id ? (
                    <>
                      <Button size="sm" className={tidelinePrimaryButtonClass} onClick={() => void remove(ev)}>Delete it</Button>
                      <Button size="sm" variant="secondary" className={tidelineSecondaryButtonClass} onClick={() => setConfirmDelete(null)}>Cancel</Button>
                    </>
                  ) : (
                    <Button size="sm" variant="secondary" className={tidelineSecondaryButtonClass} onClick={() => setConfirmDelete(ev.id)}>Delete</Button>
                  )}
                </div>
              </div>
            </li>
          ))}
          {rows?.length === 0 && <li className="px-4 py-3 text-sm text-tideline-muted">No evidence yet. Add the first entry above.</li>}
        </ul>
      </div>
    </PageShell>
  );
}

const EVIDENCE_UPLOAD_CONCURRENCY = 2;

function AddEvidence({ onDone, onPartialSuccess }: { onDone: (added: boolean) => void; onPartialSuccess?: () => void }) {
  const flash = useFlash();
  const fe = useFormErrors();
  const today = todayInMassachusetts();
  const [requirement, setRequirement] = useState("");
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [recordedOn, setRecordedOn] = useState(today);
  const [nextReviewOn, setNextReviewOn] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);

  async function postOne(file: File | null): Promise<{ ok: boolean; message?: string; field?: string }> {
    const fd = new FormData();
    fd.append("requirement", requirement);
    fd.append("title", title);
    fd.append("notes", notes);
    fd.append("recordedOn", recordedOn);
    if (nextReviewOn) fd.append("nextReviewOn", nextReviewOn);
    if (file) fd.append("file", file);
    let res: Response;
    try {
      res = await fetch(apiUrl("/admin/compliance/evidence"), {
        method: "POST", body: fd, credentials: "include", headers: { "X-CSRF-Token": await csrfToken_() },
      });
    } catch {
      return { ok: false, message: "The evidence could not be saved. Try again." };
    }
    if (res.ok) return { ok: true };
    const body = (await res.json().catch(() => null)) as { message?: string; field?: string } | null;
    const message = body?.message ?? (res.status === 413 ? "The file is larger than 25 MB." : "The evidence could not be saved. Please try again.");
    return { ok: false, message, field: body?.field };
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    fe.clearAll();
    if (!requirement) { fe.setFieldError("requirement", "Choose the requirement this evidence is for."); return; }
    if (!title.trim()) { fe.setFieldError("title", "Enter a title."); return; }
    setBusy(true);
    try {
      if (files.length <= 1) {
        const res = await postOne(files[0] ?? null);
        if (res.ok) {
          flash.success("Evidence added.");
          onDone(true);
          return;
        }
        if (res.field) fe.setFieldError(res.field, res.message ?? "The evidence could not be saved. Please try again.");
        flash.error(res.message ?? "The evidence could not be saved. Please try again.");
        return;
      }

      const targets = [...files];
      const failed: { file: File; message: string; field?: string }[] = [];
      let succeeded = 0;
      let cursor = 0;
      const worker = async () => {
        while (cursor < targets.length) {
          const idx = cursor++;
          const file = targets[idx];
          const res = await postOne(file);
          if (res.ok) {
            succeeded += 1;
          } else {
            failed.push({ file, message: res.message ?? "The evidence could not be saved. Please try again.", field: res.field });
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(EVIDENCE_UPLOAD_CONCURRENCY, targets.length) }, () => worker()));

      if (failed.length === 0) {
        flash.success(`${succeeded} evidence entries added.`);
        onDone(true);
        return;
      }

      setFiles(failed.map((f) => f.file));
      if (succeeded > 0) onPartialSuccess?.();
      const first = failed[0];
      const summary = failed.map((f) => `${f.file.name || "File"}: ${f.message}`).join(" ");
      fe.setFieldError(first.field ?? "file", summary);
      flash.error(succeeded > 0 ? `${succeeded} added, ${failed.length} failed. Fix or remove the failed files and try again.` : summary);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} aria-label="Add evidence" className={`mb-6 ${tidelineCardClass} p-5`}>
      <label className="mb-4 block">
        <span className={tidelineLabelClass}>Requirement</span>
        <select id="evidence-requirement" className={selectClass} value={requirement} onChange={(e) => { fe.clearField("requirement"); setRequirement(e.target.value); }}>
          <option value="">Choose a requirement</option>
          {REQUIREMENTS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
        </select>
        <FieldError msg={fe.errors.requirement} />
      </label>
      <TextField label="Title" id="evidence-title" maxLength={200} value={title} placeholder="FileVault is on (Arel's MacBook)"
        onChange={(e) => { fe.clearField("title"); setTitle(e.target.value); }} error={fe.errors.title} />
      <label className="mb-4 block">
        <span className={tidelineLabelClass}>Notes (optional)</span>
        <textarea rows={3} maxLength={5000} className={selectClass} value={notes} onChange={(e) => setNotes(e.target.value)} />
        <FieldError msg={fe.errors.notes} />
      </label>
      <div className="grid gap-x-4 sm:grid-cols-2">
        <TextField label="Date of the evidence" type="date" max={today} required value={recordedOn}
          onChange={(e) => setRecordedOn(e.target.value)} error={fe.errors.recordedOn} />
        <TextField label="Review again by (optional)" type="date" value={nextReviewOn}
          onChange={(e) => setNextReviewOn(e.target.value)} error={fe.errors.nextReviewOn} />
      </div>
      <div className="mb-4">
        <label className="block">
          <span className={tidelineLabelClass}>Files (optional): PDF, PNG, JPEG or text, at most 25 MB each</span>
          <input
            type="file"
            multiple
            disabled={busy}
            accept="application/pdf,image/png,image/jpeg,text/plain"
            className="block w-full text-sm text-tideline-slate file:mr-3 file:rounded-lg file:border file:border-tideline-line file:bg-tideline-fog file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-tideline-abyss hover:file:bg-tideline-shoal/50"
            onChange={(e) => {
              const chosen = Array.from(e.target.files ?? []);
              e.target.value = "";
              if (chosen.length === 0) return;
              fe.clearField("file");
              setFiles((prev) => [...prev, ...chosen]);
            }}
          />
        </label>
        {files.length > 0 && (
          <ul aria-label="Selected files" className="mt-2 space-y-1">
            {files.map((f, idx) => (
              <li key={`${f.name}-${f.size}-${idx}`} className="flex items-center justify-between rounded-lg border border-tideline-line bg-tideline-fog px-3 py-1.5 text-sm">
                <span className="tideline-mono truncate text-tideline-abyss">{f.name}</span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setFiles((prev) => prev.filter((_, j) => j !== idx))}
                  className="ml-3 shrink-0 text-tideline-muted hover:text-tideline-magenta disabled:opacity-50"
                  aria-label={`Remove ${f.name}`}
                >
                  ✕
                </button>
              </li>
            ))}
          </ul>
        )}
        <FieldError msg={fe.errors.file} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button className={tidelinePrimaryButtonClass} disabled={busy}>{busy ? "Saving…" : "Add the evidence"}</Button>
        <Button type="button" variant="secondary" className={tidelineSecondaryButtonClass} disabled={busy} onClick={() => onDone(false)}>Cancel</Button>
      </div>
    </form>
  );
}
