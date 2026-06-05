import { useCallback, useEffect, useState } from "react";
import { usePageTitle } from "../usePageTitle";
import { Link } from "react-router-dom";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { StatusBadge } from "./MyApplications";

type QueueApp = {
  id: string;
  kind: string;
  status: string;
  note?: string;
  applicantEmail: string;
  applicantName?: string | null;
  phone?: string;
  vessel?: { name?: string; type?: string; loaFt?: number };
};

// allowed admin actions per current status
const ACTIONS: Record<string, { label: string; verb: string }[]> = {
  submitted: [
    { label: "Start review", verb: "start-review" },
    { label: "Approve", verb: "approve" },
    { label: "Reject", verb: "reject" },
  ],
  under_review: [
    { label: "Approve", verb: "approve" },
    { label: "Reject", verb: "reject" },
  ],
  approved: [
    { label: "Assign", verb: "assign" },
    { label: "Reject", verb: "reject" },
  ],
};

export default function AdminApplications() {
  usePageTitle("Review applications");
  const brand = useBrand();
  const [apps, setApps] = useState<QueueApp[]>([]);

  const load = useCallback(async () => {
    const { data } = await api.GET("/admin/applications");
    setApps((data as QueueApp[]) ?? []);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(id: string, verb: string) {
    await api.POST(`/admin/applications/{id}/${verb}` as never, { params: { path: { id } }, body: {} } as never);
    await load();
  }

  return (
    <main className="min-h-screen bg-slate-50 p-6">
      <div className="max-w-3xl mx-auto">
        <Link to="/" className="text-sm text-slate-400 hover:text-slate-600">← Back to map</Link>
        <h1 className="text-2xl font-bold mt-2 mb-6" style={{ color: brand }}>Application review queue</h1>
        <ul className="space-y-3">
          {apps.map((a) => (
            <li key={a.id} className="rounded-xl border bg-white p-4">
              <div className="flex justify-between items-center">
                <div>
                  <Link to={`/admin/applications/${a.id}`} className="font-medium text-slate-800 hover:underline">{a.applicantName || a.applicantEmail}</Link>
                  <div className="text-xs text-slate-400">{a.kind} · {a.applicantEmail}{a.phone ? ` · ${a.phone}` : ""}</div>
                  {a.vessel?.name && (
                    <div className="text-sm text-slate-600 mt-1">
                      🛥 {a.vessel.name} · {a.vessel.type}{a.vessel.loaFt ? ` · ${a.vessel.loaFt} ft` : ""}
                    </div>
                  )}
                  {a.note && <div className="text-sm text-slate-500 mt-1">“{a.note}”</div>}
                </div>
                <div className="flex items-center gap-3">
                  <Link to={`/admin/applications/${a.id}`} className="text-sm hover:underline" style={{ color: brand }}>Open →</Link>
                  <StatusBadge status={a.status} />
                </div>
              </div>
              {(ACTIONS[a.status] ?? []).length > 0 && (
                <div className="mt-3 flex gap-2">
                  {(ACTIONS[a.status] ?? []).map((act2) => (
                    <button key={act2.verb} onClick={() => void act(a.id, act2.verb)}
                      className="rounded border px-2 py-1 text-sm hover:bg-slate-50" style={{ color: brand, borderColor: brand }}>
                      {act2.label}
                    </button>
                  ))}
                </div>
              )}
            </li>
          ))}
          {apps.length === 0 && <li className="text-slate-400">No applications.</li>}
        </ul>
      </div>
    </main>
  );
}
