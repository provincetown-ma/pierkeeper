import { useEffect, useState } from "react";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useAuth } from "../auth/AuthProvider";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { PageShell } from "../ui/PageShell";
import { Button } from "../ui/Button";
import { BRIEFING, BRIEFING_VERSION } from "./briefing";
import { StateBadge, formatDay } from "./shared";

type Training = components["schemas"]["ComplianceTraining"];

// Training (#266, 201 CMR 17.04(8)): the security briefing, and each super user's yearly
// confirmation.
export default function TrainingPage() {
  usePageTitle("Training");
  const flash = useFlash();
  const { me } = useAuth();
  const [data, setData] = useState<Training | null>(null);
  const [read, setRead] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void api.GET("/admin/compliance/training").then(({ data }) => data && setData(data));
  }, []);

  async function confirm() {
    setBusy(true);
    await apiCall(() => api.POST("/admin/compliance/training", { body: { briefingVersion: BRIEFING_VERSION } }), {
      flash,
      success: "Thank you. Your confirmation is recorded.",
      onSuccess: (d) => { if (d) setData(d); setRead(false); },
    });
    setBusy(false);
  }

  const mine = data?.people.find((p) => p.email.toLowerCase() === me?.email.toLowerCase());
  const stale = data && data.briefingVersion !== BRIEFING_VERSION;
  return (
    <PageShell
      title="Security training"
      subtitle="Every super user reads this briefing and confirms it once a year. It takes about ten minutes."
      maxWidth="max-w-3xl"
    >
      {stale && <p className="mb-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">This page is out of date. Reload it to read the current briefing.</p>}
      <article aria-label="Security briefing" className="mb-6 rounded-xl border bg-white p-5 text-sm text-slate-800">
        {BRIEFING.map((section) => (
          <section key={section.heading} className="mb-4 last:mb-0">
            <h2 className="mb-1 font-semibold text-slate-800">{section.heading}</h2>
            <ul className="list-disc space-y-1 pl-5">
              {section.points.map((p) => <li key={p}>{p}</li>)}
            </ul>
          </section>
        ))}
      </article>
      <div className="mb-8 rounded-xl border bg-white p-5 text-sm">
        {mine?.confirmedOn && (
          <p className="mb-3 text-slate-600">You last confirmed on {formatDay(mine.confirmedOn)}. Next by {formatDay(mine.dueOn)}.</p>
        )}
        <label className="mb-3 flex items-start gap-2 text-slate-700">
          <input type="checkbox" className="mt-1" checked={read} onChange={(e) => setRead(e.target.checked)} />
          I read and understood this briefing, and I will follow it.
        </label>
        <Button disabled={!read || busy || !!stale} onClick={() => void confirm()}>{busy ? "Saving…" : "Confirm"}</Button>
      </div>
      <h2 className="mb-2 font-semibold text-slate-700">Super users</h2>
      <ul className="divide-y rounded-xl border bg-white">
        {data?.people.map((p) => (
          <li key={p.id} className="flex flex-col gap-1 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="font-medium text-slate-800">{p.name}</div>
              <div className="text-slate-500">
                {p.confirmedOn ? `Confirmed ${formatDay(p.confirmedOn)} · next by ${formatDay(p.dueOn)}` : "Not confirmed yet"}
              </div>
            </div>
            <StateBadge state={p.state} />
          </li>
        ))}
      </ul>
    </PageShell>
  );
}
