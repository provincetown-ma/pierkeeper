import { useEffect, useMemo, useState, type ChangeEvent, type ReactNode } from "react";
import { Link } from "react-router";
import type { InventoryImportError, InventoryImportResult, InventoryImportRowError, InventoryRoot } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverField, serverMessage } from "../lib/apiCall";
import { slugify } from "../lib/slugify";
import { FieldError } from "../lib/formErrors";
import { PageShell } from "../ui/PageShell";
import { Button } from "../ui/Button";
import { traitKey } from "../inventory/admin";
import {
  buildImport,
  columnLabels,
  detectHeaderRow,
  distinctValues,
  guessCode,
  guessMapping,
  isBlankRow,
  looksPersonal,
  parseCsv,
  traitValueCounts,
  type GroupSource,
  type ImportFieldType,
  type ImportMapping,
  type TraitMapping,
} from "../inventory/importParse";

// TraitRow is one trait of the mapping, as the admin types it.
type TraitRow = { label: string; fieldType: ImportFieldType; kind: "column" | "choices"; col: number; choices: string };

const input = "w-full rounded-sm border border-slate-300 px-2 py-1";
const SAMPLE = 5;
const MAX_LINES = 50; // the most lines shown in one problems list
const PERSONAL = "This column may hold personal details. Only map place information.";

// readText reads a file as text. jsdom and older browsers may lack File.text().
function readText(file: File): Promise<string> {
  if (typeof file.text === "function") return file.text();
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result ?? ""));
    r.onerror = () => reject(r.error);
    r.readAsText(file);
  });
}

// Step is one numbered section of the wizard.
function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="rounded-xl border bg-white p-4 space-y-3 text-sm">
      <h2 className="font-semibold text-slate-800">
        {n}. {title}
      </h2>
      {children}
    </section>
  );
}

// AdminInventoryImport is the "Import places" wizard. The admin uploads a CSV, chooses the
// rows, maps the columns, checks the preview and imports. All parsing happens in the browser,
// and the request carries only the place columns (code, group, traits, GPS).
export default function AdminInventoryImport() {
  usePageTitle("Import places");
  const brand = useBrand();
  const flash = useFlash();

  const [roots, setRoots] = useState<InventoryRoot[]>([]);
  const [fileName, setFileName] = useState("");
  const [all, setAll] = useState<string[][] | null>(null);
  const [headerIdx, setHeaderIdx] = useState(0);
  const [filterCol, setFilterCol] = useState(-1);
  const [filterValue, setFilterValue] = useState("");
  const [rootId, setRootId] = useState(""); // "" = a new inventory
  const [rootName, setRootName] = useState("");
  const [rootSlug, setRootSlug] = useState(""); // filled from the name until the admin edits it
  const [slugEdited, setSlugEdited] = useState(false);
  const [slugError, setSlugError] = useState("");
  const [codeCol, setCodeCol] = useState(0);
  const [leadingCode, setLeadingCode] = useState(false);
  const [group, setGroup] = useState<GroupSource>({ kind: "none" });
  const [gpsCol, setGpsCol] = useState(-1);
  const [traits, setTraits] = useState<TraitRow[]>([]);
  const [existingCodes, setExistingCodes] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [rowErrors, setRowErrors] = useState<InventoryImportRowError[]>([]);
  const [result, setResult] = useState<InventoryImportResult | null>(null);
  const [resultSlug, setResultSlug] = useState(""); // the imported tree's slug, for its link

  useEffect(() => {
    void api.GET("/admin/inventory").then(({ data }) => setRoots(data ?? []));
  }, []);

  // An existing inventory: read its codes, so the preview can say which units it updates.
  useEffect(() => {
    if (!rootId) {
      setExistingCodes(new Set());
      return;
    }
    void api.GET("/admin/inventory/{rootId}", { params: { path: { rootId } } }).then(({ data }) =>
      setExistingCodes(new Set((data?.nodes ?? []).map((n) => n.code.trim()).filter((c) => c !== ""))),
    );
  }, [rootId]);

  const header = all?.[headerIdx] ?? [];
  const data = useMemo(() => (all ? all.slice(headerIdx + 1) : []), [all, headerIdx]);
  const labels = columnLabels(header);
  // lineOf gives the line in the spreadsheet of a data row (1-based, header included).
  const lineOf = (row: number) => headerIdx + row + 2;

  // reguessCode guesses the code column again on the rows the filter keeps. A sheet may mix
  // places whose codes differ (kayak "001 - …" and dock "N. Floating 3").
  function reguessCode(col: number, value: string) {
    const kept = data.filter((r) => !isBlankRow(r) && (col < 0 || value === "" || (r[col] ?? "").trim() === value));
    const g = guessCode(header, kept);
    setCodeCol(g.codeCol);
    setLeadingCode(g.leadingCode);
  }

  // applyGuess sets the mapping to the first guess for a header row.
  function applyGuess(rows: string[][], h: number) {
    const g = guessMapping(rows[h] ?? [], rows.slice(h + 1));
    setCodeCol(g.codeCol);
    setLeadingCode(g.leadingCode);
    setFilterCol(g.filterCol ?? -1);
    setFilterValue("");
    setGroup(g.group);
    setGpsCol(g.gpsCol ?? -1);
    setTraits([]);
  }

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const picker = e.target;
    const rows = parseCsv(await readText(file));
    // Reset the input, so the same file can be chosen again after a change in it.
    picker.value = "";
    setResult(null);
    setRowErrors([]);
    if (rows.length < 2) {
      setAll(null);
      flash.error("This file has no rows to import. Choose a CSV file with a header row.");
      return;
    }
    const h = detectHeaderRow(rows);
    setFileName(file.name);
    setAll(rows);
    setHeaderIdx(h);
    applyGuess(rows, h);
  }

  const mapping: ImportMapping | null = useMemo(() => {
    if (!all) return null;
    if (!rootId && rootName.trim() === "") return null;
    const tm: TraitMapping[] = traits
      .filter((t) => t.label.trim() !== "")
      .map((t) => ({
        label: t.label,
        fieldType: t.fieldType,
        source:
          t.kind === "choices"
            ? { kind: "choices", col: t.col, choices: t.choices.split(",").map((c) => c.trim()).filter(Boolean) }
            : { kind: "column", col: t.col },
      }));
    return {
      root: rootId ? { rootId } : { rootName, rootSlug },
      filter: filterCol >= 0 && filterValue !== "" ? { col: filterCol, value: filterValue } : undefined,
      codeCol,
      leadingCode,
      group,
      traits: tm,
      gpsCol: gpsCol >= 0 ? gpsCol : undefined,
    };
  }, [all, rootId, rootName, rootSlug, traits, filterCol, filterValue, codeCol, leadingCode, group, gpsCol]);

  const built = useMemo(() => (mapping ? buildImport(data, mapping) : null), [data, mapping]);

  // A new request makes old row errors wrong: their indexes name other units now.
  useEffect(() => setRowErrors([]), [built]);

  // dupTraits holds the trait rows whose key another row has too. The import waits for a fix.
  const dupTraits = useMemo(() => {
    const seen = new Map<string, number>();
    const out = new Set<number>();
    traits.forEach((t, i) => {
      const k = traitKey(t.label);
      if (k === "") return;
      const first = seen.get(k);
      if (first !== undefined) {
        out.add(first);
        out.add(i);
      } else seen.set(k, i);
    });
    return out;
  }, [traits]);

  async function runImport() {
    if (!built) return;
    setBusy(true);
    setRowErrors([]);
    await apiCall(() => api.POST("/admin/inventory/import", { body: built.request }), {
      flash,
      success: "Places imported.",
      onSuccess: (r) => {
        if (!r) return;
        setResult(r);
        // The server may have changed the slug (kayak-racks-2), so read it back for the link.
        void api.GET("/admin/inventory").then(({ data }) => setResultSlug(data?.find((x) => x.id === r.rootId)?.slug ?? ""));
      },
      onError: (_status, body) => {
        if (serverField(body) === "rootSlug") {
          setSlugError(serverMessage(body) ?? "Check the link.");
          return false;
        }
        const errs = (body as InventoryImportError | undefined)?.rowErrors;
        if (errs && errs.length > 0) {
          setRowErrors(errs);
          flash.error(serverMessage(body) ?? "Some rows have problems. Nothing was imported.");
          return true;
        }
        return false;
      },
    });
    setBusy(false);
  }

  // personalNote warns (it does not block) when a mapped column looks like a person field.
  const personalNote = (col: number) =>
    col >= 0 && looksPersonal(header[col] ?? "") ? <span className="block text-xs text-amber-700">{PERSONAL}</span> : null;

  const colSelect = (value: number, onChange: (v: number) => void, label: string, none?: string, mapped = true) => (
    <div>
      <label className="block">
        <span className="block text-slate-600 mb-1">{label}</span>
        <select className={input} value={value} onChange={(e) => onChange(Number(e.target.value))}>
          {none !== undefined && <option value={-1}>{none}</option>}
          {labels.map((l, i) => (
            <option key={i} value={i}>
              {l}
            </option>
          ))}
        </select>
      </label>
      {mapped && personalNote(value)}
    </div>
  );

  const setTrait = (i: number, patch: Partial<TraitRow>) => setTraits((cur) => cur.map((t, j) => (j === i ? { ...t, ...patch } : t)));

  if (result) {
    const root = resultSlug || result.rootId;
    return (
      <PageShell title="Import places" backLink={{ to: "/admin/inventory", label: "Inventory" }} maxWidth="max-w-3xl">
        <section aria-label="Import result" role="status" className="rounded-xl border border-green-200 bg-green-50 p-4 space-y-2 text-sm">
          <p className="font-medium text-green-900">The places are imported.</p>
          <ul className="list-disc pl-5 text-green-900">
            <li>{result.created} new units</li>
            <li>{result.updated} units updated</li>
            <li>{result.groupsCreated} new groups</li>
          </ul>
          <Link to={`/admin/inventory/${root}`} className="underline" style={{ color: brand }}>
            Open the inventory
          </Link>
        </section>
      </PageShell>
    );
  }

  const preview = built?.preview;
  const updates = built ? built.request.units.filter((u) => existingCodes.has(u.code)).length : 0;
  const blocked = !built || built.request.units.length === 0 || (preview?.duplicateCodes.length ?? 0) > 0 || dupTraits.size > 0;

  return (
    <PageShell
      title="Import places"
      subtitle="Load your places from a spreadsheet. Save it as CSV first. Only the place columns are sent: code, group, traits and GPS. Names, emails and other personal columns stay on your computer."
      backLink={{ to: "/admin/inventory", label: "Inventory" }}
      maxWidth="max-w-3xl"
    >
      <div className="space-y-4">
        <Step n={1} title="Upload">
          <label className="block">
            <span className="block text-slate-600 mb-1">CSV file</span>
            <input type="file" accept=".csv,text/csv" onChange={(e) => void onFile(e)} />
          </label>
          {all && (
            <p className="text-slate-500">
              {fileName}: {all.length} lines.
            </p>
          )}
        </Step>

        {all && (
          <Step n={2} title="Rows">
            <label className="block">
              <span className="block text-slate-600 mb-1">Header row</span>
              <select
                className={input}
                value={headerIdx}
                onChange={(e) => {
                  const h = Number(e.target.value);
                  setHeaderIdx(h);
                  applyGuess(all, h);
                }}
              >
                {all.slice(0, 10).map((r, i) => (
                  <option key={i} value={i}>
                    Line {i + 1}: {r.filter((c) => c !== "").slice(0, 4).join(", ") || "(empty)"}
                  </option>
                ))}
              </select>
            </label>
            <div className="grid gap-2 sm:grid-cols-2">
              {colSelect(
                filterCol,
                (v) => {
                  setFilterCol(v);
                  setFilterValue("");
                  reguessCode(v, "");
                },
                "Only rows where this column…",
                "Use every row",
                false,
              )}
              {filterCol >= 0 && (
                <label className="block">
                  <span className="block text-slate-600 mb-1">…has this value</span>
                  <select className={input} value={filterValue} onChange={(e) => {
                      setFilterValue(e.target.value);
                      reguessCode(filterCol, e.target.value);
                    }}
                  >
                    <option value="">Any value</option>
                    {distinctValues(data, filterCol).map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            <p className="text-xs text-slate-500">Rows with an empty code, or the code "Test", are left out. The preview lists them.</p>
          </Step>
        )}

        {all && (
          <Step n={3} title="Columns">
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="block">
                <span className="block text-slate-600 mb-1">Inventory</span>
                <select className={input} value={rootId} onChange={(e) => setRootId(e.target.value)}>
                  <option value="">A new inventory</option>
                  {roots.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </label>
              {!rootId && (
                <label className="block">
                  <span className="block text-slate-600 mb-1">Name of the new inventory</span>
                  <input
                    className={input}
                    placeholder="Kayak racks"
                    value={rootName}
                    onChange={(e) => {
                      setRootName(e.target.value);
                      if (!slugEdited) setRootSlug(slugify(e.target.value));
                    }}
                  />
                </label>
              )}
              {!rootId && (
                <div>
                  <label className="block">
                    <span className="block text-slate-600 mb-1">Link of the new inventory</span>
                    <input
                      className={slugError ? "w-full rounded-sm border border-red-500 px-2 py-1" : input}
                      placeholder="kayak-racks"
                      value={rootSlug}
                      onChange={(e) => {
                        setSlugError("");
                        setSlugEdited(true);
                        setRootSlug(e.target.value);
                      }}
                    />
                  </label>
                  <FieldError msg={slugError} />
                </div>
              )}
              {colSelect(codeCol, setCodeCol, "Code column")}
              <label className="flex items-end gap-2 pb-1">
                <input type="checkbox" checked={leadingCode} onChange={(e) => setLeadingCode(e.target.checked)} />
                <span className="text-slate-700">Take the code before " - " ("001 - Harbor Rd Top" gives "001")</span>
              </label>
              <div>
              <label className="block">
                <span className="block text-slate-600 mb-1">Group</span>
                <select
                  className={input}
                  value={group.kind === "column" ? String(group.col) : group.kind}
                  onChange={(e) => {
                    const v = e.target.value;
                    setGroup(v === "none" ? { kind: "none" } : v === "fromCode" ? { kind: "fromCode" } : { kind: "column", col: Number(v) });
                  }}
                >
                  <option value="none">No groups (units go straight under the inventory)</option>
                  <option value="fromCode">The code without its number ("N. Floating 3" gives "N. Floating")</option>
                  {labels.map((l, i) => (
                    <option key={i} value={i}>
                      Column: {l}
                    </option>
                  ))}
                </select>
              </label>
              {group.kind === "column" && personalNote(group.col)}
              </div>
              {colSelect(gpsCol, setGpsCol, "GPS column", "No GPS")}
            </div>

            <div className="space-y-2">
              <div className="font-medium text-slate-700">Traits</div>
              {traits.length === 0 && <p className="text-xs text-slate-500">No traits. Add one to sort the units, for example a level on a rack.</p>}
              <ul aria-label="Trait mapping" className="space-y-2">
                {traits.map((t, i) => (
                  <li key={i} className="grid gap-2 rounded-sm border border-slate-200 p-2 sm:grid-cols-2">
                    <div>
                      <label className="block">
                        <span className="block text-slate-600 mb-1">Trait name</span>
                        <input className={input} placeholder="Level" value={t.label} onChange={(e) => setTrait(i, { label: e.target.value })} />
                      </label>
                      {dupTraits.has(i) && <span className="block text-xs text-red-700">Another trait has the same name. Give each trait its own name.</span>}
                    </div>
                    <label className="block">
                      <span className="block text-slate-600 mb-1">Trait type</span>
                      <select className={input} value={t.fieldType} onChange={(e) => {
                          const fieldType = e.target.value as ImportFieldType;
                          // Only a choice or a text trait can find a choice in the cell.
                          setTrait(i, fieldType === "select" || fieldType === "text" ? { fieldType } : { fieldType, kind: "column" });
                        }}
                      >
                        <option value="select">Choice</option>
                        <option value="text">Text</option>
                        <option value="number">Number</option>
                        <option value="boolean">Yes / no</option>
                      </select>
                    </label>
                    <label className="block">
                      <span className="block text-slate-600 mb-1">Take the value</span>
                      <select className={input} value={t.kind} onChange={(e) => setTrait(i, { kind: e.target.value as TraitRow["kind"] })}>
                        <option value="column">From the whole cell</option>
                        {(t.fieldType === "select" || t.fieldType === "text") && (
                          <option value="choices">Find one of these choices in the cell</option>
                        )}
                      </select>
                    </label>
                    {colSelect(t.col, (v) => setTrait(i, { col: v }), "In column")}
                    {t.kind === "choices" && (
                      <div className="sm:col-span-2">
                        <label className="block">
                          <span className="block text-slate-600 mb-1">Choices (separate them with commas)</span>
                          <input className={input} placeholder="Top, Middle, Bottom" value={t.choices} onChange={(e) => setTrait(i, { choices: e.target.value })} />
                        </label>
                        <span className="block text-xs text-slate-500">The longest choice found wins: "Middle Upper" before "Middle".</span>
                      </div>
                    )}
                    <div className="sm:col-span-2">
                      <button type="button" className="text-xs text-slate-500 hover:text-red-600" onClick={() => setTraits((cur) => cur.filter((_, j) => j !== i))}>
                        Remove trait
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                className="text-sm underline text-slate-700"
                onClick={() => setTraits((cur) => [...cur, { label: "", fieldType: "select", kind: "choices", col: codeCol, choices: "" }])}
              >
                + Add trait
              </button>
            </div>
          </Step>
        )}

        {all && (
          <Step n={4} title="Preview">
            {!built || !preview ? (
              <p className="text-slate-500">Choose an inventory, or name a new one, to see the preview.</p>
            ) : (
              <>
                <p className="text-slate-700">
                  {preview.total} units
                  {preview.groups.length > 0 && ` in ${preview.groups.length} groups`}
                  {updates > 0 && ` · ${updates} already exist and will be updated`}.
                </p>
                {preview.groups.length > 0 && (
                  <ul aria-label="Groups" className="list-disc pl-5 text-slate-600">
                    {preview.groups.map((g) => (
                      <li key={g.name}>
                        {g.name}: {g.count} {g.count === 1 ? "unit" : "units"}
                      </li>
                    ))}
                  </ul>
                )}
                {traitValueCounts(built.request).map((t) => (
                  <p key={t.label} className="text-slate-600">
                    <span className="font-medium text-slate-700">{t.label}:</span> {t.values.map((v) => `${v.value} ${v.count}`).join(" · ")}
                  </p>
                ))}
                {built.request.units.length > 0 && (
                  <div>
                    <div className="font-medium text-slate-700">First units</div>
                    <ul aria-label="Sample units" className="text-slate-600">
                      {built.request.units.slice(0, SAMPLE).map((u, i) => (
                        <li key={i}>
                          {[u.code, u.group ?? "(no group)", ...Object.values(u.traits ?? {}).map(String), u.point ? "GPS" : ""].filter(Boolean).join(" · ")}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <Problems
                  duplicates={preview.duplicateCodes}
                  small={preview.smallGroups}
                  skipped={preview.skipped.map((s) => `Line ${lineOf(s.row)}: ${s.reason === "test row" ? `"${s.cell}" is a test row` : "no code"}`)}
                  unmatched={preview.unmatched.map((u) => `Line ${lineOf(u.row)} (${u.code}): no ${u.trait} found in "${u.cell}"`)}
                  badGps={preview.badGps.map((b) => `Line ${lineOf(b.row)} (${b.code}): cannot read "${b.cell}"`)}
                />
                {rowErrors.length > 0 && (
                  <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3">
                    <div className="font-medium text-red-900">The server refused these rows. Nothing was imported.</div>
                    <ul aria-label="Row errors" className="list-disc pl-5 text-red-900">
                      {rowErrors.map((e, i) => {
                        const row = preview.unitRows[e.index];
                        return (
                          <li key={i}>
                            {row !== undefined ? `Line ${lineOf(row)}` : `Unit ${e.index + 1}`}
                            {e.code && ` (${e.code})`}: {e.message}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
                <Button type="button" disabled={blocked || busy} onClick={() => void runImport()}>
                  {busy ? "Importing…" : `Import ${preview.total} units`}
                </Button>
                {preview.duplicateCodes.length > 0 && <p className="text-xs text-red-700">Fix the duplicate codes in the file first.</p>}
              </>
            )}
          </Step>
        )}
      </div>
    </PageShell>
  );
}

// Problems lists what the preview found. Duplicate codes block the import; the rest are
// warnings.
function Problems({
  duplicates,
  small,
  skipped,
  unmatched,
  badGps,
}: {
  duplicates: string[];
  small: { name: string; count: number }[];
  skipped: string[];
  unmatched: string[];
  badGps: string[];
}) {
  const parts: { title: string; lines: string[]; tone: "red" | "amber" }[] = [
    { title: "Duplicate codes in the file", lines: duplicates.map((c) => `Code ${c} is on more than one row.`), tone: "red" },
    { title: "Possible typos", lines: small.map((g) => `Check the group name: ${g.name} (${g.count} ${g.count === 1 ? "place" : "places"})`), tone: "amber" },
    { title: "Rows left out", lines: skipped, tone: "amber" },
    { title: "No trait found", lines: unmatched, tone: "amber" },
    { title: "GPS not read", lines: badGps, tone: "amber" },
  ].filter((p) => p.lines.length > 0) as { title: string; lines: string[]; tone: "red" | "amber" }[];
  if (parts.length === 0) return <p className="text-green-800">No problems found.</p>;
  return (
    <div className="space-y-2">
      {parts.map((p) => (
        <section
          key={p.title}
          aria-label={p.title}
          className={`rounded-lg border p-3 ${p.tone === "red" ? "border-red-200 bg-red-50 text-red-900" : "border-amber-200 bg-amber-50 text-amber-900"}`}
        >
          <div className="font-medium">
            {p.title} ({p.lines.length})
          </div>
          <ul className="list-disc pl-5">
            {p.lines.slice(0, MAX_LINES).map((l, i) => (
              <li key={i}>{l}</li>
            ))}
            {p.lines.length > MAX_LINES && <li>and {p.lines.length - MAX_LINES} more</li>}
          </ul>
        </section>
      ))}
    </div>
  );
}
