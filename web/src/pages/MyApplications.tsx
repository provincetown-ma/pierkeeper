import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";

type Application = { id: string; kind: string; status: string; note?: string };

const KIND_LABEL: Record<string, string> = {
  point: "New location",
  claim_existing: "Existing mooring",
  claim_box: "Pre-approved zone",
};

export default function MyApplications() {
  const brand = useBrand();
  const [apps, setApps] = useState<Application[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    void api.GET("/applications/mine").then(({ data }) => {
      setApps((data as Application[]) ?? []);
      setLoaded(true);
    });
  }, []);

  return (
    <main className="min-h-screen bg-slate-50 p-6">
      <div className="max-w-2xl mx-auto">
        <Link to="/" className="text-sm text-slate-400 hover:text-slate-600">← Back to map</Link>
        <h1 className="text-2xl font-bold mt-2 mb-6" style={{ color: brand }}>My applications</h1>
        {!loaded ? (
          <p className="text-slate-400">Loading…</p>
        ) : apps.length === 0 ? (
          <p className="text-slate-500">No applications yet. <Link to="/" className="underline" style={{ color: brand }}>Get a mooring →</Link></p>
        ) : (
          <ul className="divide-y rounded-xl border bg-white">
            {apps.map((a) => (
              <li key={a.id} className="flex justify-between items-center px-4 py-3">
                <span>{KIND_LABEL[a.kind] ?? a.kind}</span>
                <StatusBadge status={a.status} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </main>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const color: Record<string, string> = {
    submitted: "bg-slate-200 text-slate-700",
    under_review: "bg-amber-100 text-amber-800",
    approved: "bg-blue-100 text-blue-800",
    assigned: "bg-green-100 text-green-800",
    rejected: "bg-red-100 text-red-700",
    withdrawn: "bg-slate-100 text-slate-500",
  };
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${color[status] ?? "bg-slate-100"}`}>{status.replace("_", " ")}</span>;
}
