import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverMessage } from "../lib/apiCall";
import { FieldError } from "../lib/formErrors";
import { PageShell } from "../ui/PageShell";
import { Button } from "../ui/Button";
import { formatDay, selectClass } from "./shared";

type Monitoring = components["schemas"]["ComplianceMonitoring"];
type Finding = Monitoring["findings"][number];

// Monitoring (#266, 201 CMR 17.04(4)): the server checks the Logbook every day. Nobody is
// emailed when it finds nothing; it records a monthly entry by itself. A finding stays open
// until a super user reviews it here.
export default function MonitoringPage() {
  usePageTitle("Monitoring");
  const [data, setData] = useState<Monitoring | null>(null);

  const load = useCallback(async () => {
    const { data } = await api.GET("/admin/compliance/monitoring");
    if (data) setData(data);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const open = data?.findings.filter((f) => !f.reviewedOn) ?? [];
  const done = data?.findings.filter((f) => f.reviewedOn) ?? [];
  const t = data?.thresholds;
  return (
    <PageShell
      title="Monitoring"
      subtitle="The server checks the Logbook of every municipality each day. You are emailed only when it finds something."
      maxWidth="max-w-3xl"
    >
      {t && (
        <div className="mb-6 rounded-xl border bg-white p-5 text-sm text-slate-700">
          <h2 className="mb-2 font-semibold text-slate-800">What the check looks for</h2>
          <ul className="list-disc space-y-1 pl-5">
            <li>A staff member opens more than {t.documentsPerDay} resident documents in one day, or more than {t.documentsPerMonth} in a month.</li>
            <li>The same account is locked by wrong passwords {t.repeatedLocks} times or more in 30 days.</li>
            <li>{t.manyLocksPerDay} or more accounts are locked on one day.</li>
          </ul>
        </div>
      )}

      <h2 className="mb-2 font-semibold text-slate-700">To review</h2>
      <ul className="mb-8 space-y-3">
        {open.map((f) => <OpenFinding key={f.id} finding={f} onReviewed={() => void load()} />)}
        {data && open.length === 0 && <li className="rounded-xl border bg-white px-4 py-3 text-sm text-slate-500">Nothing to review.</li>}
      </ul>

      <h2 className="mb-2 font-semibold text-slate-700">Monthly records</h2>
      <ul className="mb-8 divide-y rounded-xl border bg-white">
        {data?.records.map((r) => (
          <li key={r.id} className="px-4 py-3 text-sm">
            <div className="font-medium text-slate-800">{r.title}</div>
            <div className="whitespace-pre-wrap text-slate-600">{r.notes}</div>
          </li>
        ))}
        {data?.records.length === 0 && <li className="px-4 py-3 text-sm text-slate-500">The first record appears after the server's next daily check.</li>}
      </ul>

      {done.length > 0 && (
        <>
          <h2 className="mb-2 font-semibold text-slate-700">Reviewed</h2>
          <ul className="divide-y rounded-xl border bg-white">
            {done.map((f) => (
              <li key={f.id} className="px-4 py-3 text-sm">
                <div className="text-slate-800">{f.summary}</div>
                <div className="text-slate-600">{f.reviewNote}</div>
                <div className="text-xs text-slate-500">Reviewed {formatDay(f.reviewedOn)} by {f.reviewedByEmail}</div>
              </li>
            ))}
          </ul>
        </>
      )}
    </PageShell>
  );
}

function OpenFinding({ finding, onReviewed }: { finding: Finding; onReviewed: () => void }) {
  const flash = useFlash();
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (!note.trim()) { setError("Say whether the activity was expected, and what you did."); return; }
    setBusy(true);
    await apiCall(() => api.POST("/admin/compliance/monitoring/{id}/review", { params: { path: { id: finding.id } }, body: { note } }), {
      flash,
      success: "Review recorded.",
      onSuccess: onReviewed,
      onError: (_status, err) => { setError(serverMessage(err) ?? "Check the note."); return false; },
    });
    setBusy(false);
  }

  return (
    <li className="rounded-xl border bg-white p-5 text-sm">
      <form onSubmit={submit} aria-label={`Review: ${finding.summary}`}>
        <p className="mb-1 font-medium text-slate-800">{finding.summary}</p>
        <p className="mb-3 text-xs text-slate-500">Found {formatDay(finding.foundOn)}</p>
        <label className="mb-3 block">
          <span className="mb-1 block font-medium text-slate-700">Your review: was it expected? What did you do?</span>
          <textarea rows={2} maxLength={5000} className={selectClass} value={note} onChange={(e) => setNote(e.target.value)} />
          <FieldError msg={error} />
        </label>
        <p className="mb-3 text-xs text-slate-500">If it was not expected, follow the incident procedure and record it on the Incidents page.</p>
        <Button disabled={busy}>{busy ? "Saving…" : "Record the review"}</Button>
      </form>
    </li>
  );
}
