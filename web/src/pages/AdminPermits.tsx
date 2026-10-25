import { useMemo, useState, type ReactNode } from "react";
import { RECORD_FILTERS, type HMRecord, type RecordFilterKey } from "../lib/records";
import { RecordCard } from "../ui/RecordCard";

// RecordsRegistry is the console's "Permits" tab: EVERY permit record, of any status — an
// application still in review, an active permit, a rejected, withdrawn, expired or revoked
// one. An application is a permit that is not approved yet, so they are one list. The
// filters keep it from getting cluttered: a search box, a status facet, year and type.
// Each row is the same RecordCard the queue uses, and opens the record's one page.
export function RecordsRegistry({
  records,
  brand,
  actionsFor,
}: {
  records: HMRecord[];
  brand: string;
  actionsFor: (r: HMRecord) => ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<RecordFilterKey>("all");
  const [year, setYear] = useState("all");
  const [type, setType] = useState("all");

  const years = useMemo(
    () => [...new Set(records.map((r) => r.year).filter((y): y is string => !!y))].sort((a, b) => b.localeCompare(a)),
    [records],
  );
  const types = useMemo(() => [...new Set(records.map((r) => r.typeName))].sort(), [records]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const facet = RECORD_FILTERS.find((f) => f.key === status) ?? RECORD_FILTERS[0];
    return records.filter((r) => {
      if (q) {
        const hay = [r.permitNumber, r.reference, r.who, r.app?.applicantEmail, r.typeName].filter(Boolean).join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (!facet.match(r)) return false;
      if (year !== "all" && r.year !== year) return false;
      if (type !== "all" && r.typeName !== type) return false;
      return true;
    });
  }, [records, query, status, year, type]);

  const noun = (n: number) => `record${n === 1 ? "" : "s"}`;

  return (
    <>
      <div className="mb-4 space-y-3">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search permit #, application #, person, type…"
          aria-label="Search permits"
          className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-slate-400 focus:outline-hidden"
        />
        <div className="flex flex-wrap items-center gap-2">
          {RECORD_FILTERS.map((f) => (
            <button
              key={f.key}
              onClick={() => setStatus(f.key)}
              aria-pressed={status === f.key}
              className={`rounded-full px-3 py-1 text-xs font-medium ${
                status === f.key ? "bg-slate-800 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <label className="flex items-center gap-1 text-slate-500">
            Year
            <select value={year} onChange={(e) => setYear(e.target.value)} aria-label="Filter by year" className="rounded-md border border-slate-300 px-2 py-1 text-slate-700">
              <option value="all">All</option>
              {years.map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1 text-slate-500">
            Type
            <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Filter by permit type" className="rounded-md border border-slate-300 px-2 py-1 text-slate-700">
              <option value="all">All</option>
              {types.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <p className="mb-2 text-xs text-slate-400">
        {filtered.length === records.length
          ? `${records.length} ${noun(records.length)}`
          : `${filtered.length} of ${records.length} ${noun(records.length)}`}
      </p>

      {filtered.length === 0 ? (
        <p className="text-sm text-slate-400">No records match.</p>
      ) : (
        <ul className="space-y-3" aria-label="Permit records">
          {filtered.map((r) => (
            <RecordCard key={r.key} record={r} brand={brand} needsAction={r.lane === "action"} actions={actionsFor(r)} />
          ))}
        </ul>
      )}
    </>
  );
}
