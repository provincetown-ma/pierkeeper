import type { ReactNode } from "react";

// DetailRow is one label/value line of a read-only detail list (<dl>). Every detail view uses
// it, so a record, a vessel and a profile all read the same way.
export function DetailRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-slate-400">{label}</dt>
      <dd className="text-slate-800 text-right wrap-break-word">{value}</dd>
    </div>
  );
}

export function ExpiredBadge() {
  return <span className="rounded-sm bg-red-100 px-1.5 py-0.5 text-xs font-medium text-red-700">Expired</span>;
}
