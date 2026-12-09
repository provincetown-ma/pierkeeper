import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverMessage } from "../lib/apiCall";
import { FieldError } from "../lib/formErrors";
import { PageShell } from "../ui/PageShell";
import { Button } from "../ui/Button";
import {
  ComplianceStatusBadge,
  formatDay,
  selectClass,
  tidelineCardClass,
  tidelineLabelClass,
  tidelinePrimaryButtonClass,
  tidelineSurfaceClass,
} from "./shared";

type Monitoring = components["schemas"]["ComplianceMonitoring"];
type Finding = Monitoring["findings"][number];

// Monitoring (#266, #548, 201 CMR 17.04(4)): the server checks the Logbook every day. Nobody is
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
      <div className={tidelineSurfaceClass}>
        {t && (
          <div className={`mb-6 ${tidelineCardClass} p-5 text-sm text-tideline-slate`}>
            <h2 className="mb-2 font-semibold text-tideline-abyss">What the check looks for</h2>
            <ul className="tideline-tabular list-disc space-y-1 pl-5">
              <li>A staff member opens more than {t.documentsPerDay} resident documents in one day, or more than {t.documentsPerMonth} in a month.</li>
              <li>The same account is locked by wrong passwords {t.repeatedLocks} times or more in 30 days.</li>
              <li>{t.manyLocksPerDay} or more accounts are locked on one day.</li>
            </ul>
          </div>
        )}

        <h2 className="mb-2 font-semibold text-tideline-abyss">To review</h2>
        <ul className="mb-8 space-y-3">
          {!data && <li className={`${tidelineCardClass} px-4 py-3 text-sm text-tideline-muted`}>Loading…</li>}
          {open.map((f) => <OpenFinding key={f.id} finding={f} onReviewed={() => void load()} />)}
          {data && open.length === 0 && (
            <li className={`${tidelineCardClass} px-4 py-3 text-sm text-tideline-muted`}>Nothing to review.</li>
          )}
        </ul>

        <h2 className="mb-2 font-semibold text-tideline-abyss">Monthly records</h2>
        <ul className={`mb-8 divide-y divide-tideline-line ${tidelineCardClass}`}>
          {data?.records.map((r) => (
            <li key={r.id} className="px-4 py-3 text-sm">
              <div className="font-medium text-tideline-abyss">{r.title}</div>
              <div className="whitespace-pre-wrap text-tideline-slate">{r.notes}</div>
            </li>
          ))}
          {data?.records.length === 0 && (
            <li className="px-4 py-3 text-sm text-tideline-muted">The first record appears after the server's next daily check.</li>
          )}
        </ul>

        {done.length > 0 && (
          <>
            <h2 className="mb-2 font-semibold text-tideline-abyss">Reviewed</h2>
            <ul className={`divide-y divide-tideline-line ${tidelineCardClass}`}>
              {done.map((f) => (
                <li key={f.id} className="px-4 py-3 text-sm">
                  <div className="mb-1 flex flex-wrap items-start justify-between gap-2">
                    <div className="font-medium text-tideline-abyss">{f.summary}</div>
                    <ComplianceStatusBadge label="Reviewed" tone="ok" />
                  </div>
                  <div className="text-tideline-slate">{f.reviewNote}</div>
                  <div className="tideline-mono tideline-tabular mt-1 text-xs text-tideline-muted">
                    Reviewed {formatDay(f.reviewedOn)} by {f.reviewedByEmail}
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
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
    <li className={`${tidelineCardClass} p-5 text-sm`}>
      <form onSubmit={submit} aria-label={`Review: ${finding.summary}`}>
        <div className="mb-1 flex flex-wrap items-start justify-between gap-2">
          <p className="font-medium text-tideline-abyss">{finding.summary}</p>
          <ComplianceStatusBadge label="Needs review" tone="action" />
        </div>
        <p className="tideline-mono tideline-tabular mb-3 text-xs text-tideline-muted">Found {formatDay(finding.foundOn)}</p>
        <label className="mb-3 block">
          <span className={tidelineLabelClass}>Your review: was it expected? What did you do?</span>
          <textarea rows={2} maxLength={5000} className={selectClass} value={note} onChange={(e) => setNote(e.target.value)} />
          <FieldError msg={error} />
        </label>
        <p className="mb-3 text-xs text-tideline-muted">If it was not expected, follow the incident procedure and record it on the Incidents page.</p>
        <Button className={tidelinePrimaryButtonClass} disabled={busy}>{busy ? "Saving…" : "Record the review"}</Button>
      </form>
    </li>
  );
}
