import Papa from "papaparse";
import type { InventoryImportRequest, InventoryImportUnit as ImportUnit, InventoryTraitDefInput } from "@harbor/core";
import { traitKey } from "./admin";

// Pure parsing for the "Import places" wizard. All parsing happens in the browser, and the
// request carries ONLY place data: the code, the group, the traits and the point. No person
// column (name, email, phone, balance) is ever read into the request.

// The request body of POST /admin/inventory/import comes from the generated contract.
export type { InventoryImportRequest, InventoryImportUnit as ImportUnit } from "@harbor/core";
export type ImportFieldType = InventoryTraitDefInput["fieldType"];
// ImportTraitDef is a trait def while it is built: options is always a list.
export type ImportTraitDef = InventoryTraitDefInput & { options: string[] };

// Where a trait takes its value: a whole column, or the longest of a list of choices found
// in a column ("Middle Upper" wins over "Middle").
export type TraitSource = { kind: "column"; col: number } | { kind: "choices"; col: number; choices: string[] };
export type TraitMapping = {
  key?: string; // empty: taken from the label
  label: string;
  fieldType: ImportFieldType;
  source: TraitSource;
};
export type GroupSource = { kind: "none" } | { kind: "column"; col: number } | { kind: "fromCode" };
export type ImportMapping = {
  root: { rootId: string } | { rootName: string; rootSlug?: string }; // rootSlug: '' = derived by the server
  filter?: { col: number; value: string }; // keep only rows where this column equals value
  codeCol: number;
  leadingCode: boolean; // take the code before " - "
  group: GroupSource;
  traits: TraitMapping[];
  gpsCol?: number;
};

// Problems shown in the preview. row is the index in the data rows given to buildImport.
export type SkippedRow = { row: number; cell: string; reason: "empty code" | "test row" };
export type UnmatchedRow = { row: number; code: string; trait: string; cell: string };
export type BadGpsRow = { row: number; code: string; cell: string };
export type ImportPreview = {
  total: number;
  groups: { name: string; count: number }[];
  skipped: SkippedRow[];
  unmatched: UnmatchedRow[];
  badGps: BadGpsRow[];
  duplicateCodes: string[];
  // Groups much smaller than the others: maybe a typo in the group name.
  smallGroups: { name: string; count: number }[];
  // unitRows[i] is the data row of request.units[i]; a server row error names a unit index.
  unitRows: number[];
};

// parseCsv reads CSV text with a real parser: quoted fields, embedded commas, CRLF. Every
// cell is trimmed. Blank rows stay, so a row's index stays its line in the sheet (line =
// index + 1); only blank rows at the end are dropped. detectHeaderRow and buildImport skip
// blank rows.
export function parseCsv(text: string): string[][] {
  const out = Papa.parse<string[]>(text, { skipEmptyLines: false });
  const rows = out.data.map((r) => r.map((c) => (c ?? "").trim()));
  while (rows.length > 0 && isBlankRow(rows[rows.length - 1])) rows.pop();
  return rows;
}

// isBlankRow tells whether every cell of a row is empty (",,,,").
export function isBlankRow(row: string[]): boolean {
  return row.every((c) => c.trim() === "");
}

// smallGroups returns the groups that are much smaller than the others: fewer units than
// half the median group size, and always a group of 1. A typo in a group name ("Middle -
// Upper" for "Middle Upper") makes such a group.
export function smallGroups(groups: { name: string; count: number }[]): { name: string; count: number }[] {
  if (groups.length === 0) return [];
  const sizes = groups.map((g) => g.count).sort((a, b) => a - b);
  const mid = Math.floor(sizes.length / 2);
  const median = sizes.length % 2 === 1 ? sizes[mid] : (sizes[mid - 1] + sizes[mid]) / 2;
  return groups.filter((g) => g.count === 1 || g.count < median / 2);
}

const PERSON_HEADER = /\b(owners?|names?|e-?mails?|phones?|address(es)?|balances?|occupants?)\b/i;

// looksPersonal tells whether a column header looks like a person field (owner, name, email,
// phone, address, balance, occupant). The wizard warns when such a column is mapped.
export function looksPersonal(header: string): boolean {
  return PERSON_HEADER.test(header);
}

// detectHeaderRow returns the index of the first row with at least 2 filled cells that fills
// more than half of the widest row. A title row ("Table 1") and a stub row ("Property,,,,")
// fail that test. A header may repeat a name; the wizard addresses columns by index. It
// returns 0 when no row passes.
export function detectHeaderRow(rows: string[][]): number {
  const width = rows.reduce((m, r) => Math.max(m, r.length), 0);
  for (let i = 0; i < rows.length; i++) {
    const filled = rows[i].filter((c) => c !== "").length;
    if (filled >= 2 && filled * 2 > width) return i;
  }
  return 0;
}

// columnLabels names each column of the header for display. A repeated name gets its 1-based
// column number ("Property (col 1)", "Property (col 16)"); an empty cell is "Column N".
export function columnLabels(header: string[]): string[] {
  const count = new Map<string, number>();
  for (const h of header) if (h !== "") count.set(h.toLowerCase(), (count.get(h.toLowerCase()) ?? 0) + 1);
  return header.map((h, i) => {
    if (h === "") return `Column ${i + 1}`;
    return (count.get(h.toLowerCase()) ?? 0) > 1 ? `${h} (col ${i + 1})` : h;
  });
}

// distinctValues lists the non-empty values of a column, in order of first appearance.
export function distinctValues(rows: string[][], col: number): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of rows) {
    const v = (r[col] ?? "").trim();
    if (v !== "" && !seen.has(v)) {
      seen.add(v);
      out.push(v);
    }
  }
  return out;
}

const collapse = (s: string) => s.trim().replace(/\s+/g, " ");
const LEADING_CODE = /^(\S+)\s+-\s+/;

// hasLeadingCode tells whether a cell looks like "001 - Harbor Rd Top".
export function hasLeadingCode(cell: string): boolean {
  return LEADING_CODE.test(cell.trim());
}

// extractCode returns the unit code of a cell. With leadingCode, "001 - Harbor Rd Top" → "001";
// a cell without " - " keeps the whole cell. Whitespace runs collapse to one space.
export function extractCode(cell: string, leadingCode: boolean): string {
  const c = cell.trim();
  if (leadingCode) {
    const m = LEADING_CODE.exec(c);
    if (m) return m[1];
  }
  return collapse(c);
}

// groupFromCode returns the code without its trailing number and the separators before it:
// "N. Floating 3" → "N. Floating", "S. Fixed 0.5" → "S. Fixed", "Float Space 10W" →
// "Float Space", "MFA-102" → "MFA". A bare number gives "".
export function groupFromCode(code: string): string {
  return collapse(code)
    .replace(/[\s._-]*\d+(?:\.\d+)?[A-Za-z]?$/, "")
    .trim();
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// choiceMatcher builds the regexes for a list of choices once and returns a function that
// gives the longest choice found in a cell (case-insensitive, on word boundaries), as the
// choice is written. "Middle Upper" wins over "Middle". The words of a choice may be joined by
// spaces or hyphens in the cell ("Middle-Upper"). No match → null.
export function choiceMatcher(choices: string[]): (cell: string) => string | null {
  const res = choices
    .map(collapse)
    .filter((c) => c !== "")
    .sort((a, b) => b.length - a.length)
    .map((choice) => {
      const body = choice.split(" ").map(escapeRe).join("[\\s-]+");
      return { choice, re: new RegExp(`(?<![A-Za-z0-9])${body}(?![A-Za-z0-9])`, "i") };
    });
  return (cell) => res.find((r) => r.re.test(cell))?.choice ?? null;
}

// matchChoice is choiceMatcher for one cell.
export function matchChoice(cell: string, choices: string[]): string | null {
  return choiceMatcher(choices)(cell);
}

const round7 = (n: number) => Math.round(n * 1e7) / 1e7;
const validPoint = (lng: number, lat: number) =>
  Number.isFinite(lng) && Number.isFinite(lat) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

// parseGps reads a GPS cell and returns [lng, lat], or null when it cannot. Formats:
// degrees and decimal minutes "N 42 3.087 , W 70 10.996" (also "N 42 02.390 W 070 11.256"),
// and decimal degrees "42.04354, -70.19080" (a stray space inside a number is allowed).
export function parseGps(cell: string): [number, number] | null {
  const s = cell.replace(/[°'"′″]/g, " ").trim();
  if (s === "") return null;
  const dm = /^([NS])\s*(\d{1,3})\s+(\d{1,2}(?:\.\d+)?)\s*,?\s*([EW])\s*(\d{1,3})\s+(\d{1,2}(?:\.\d+)?)$/i.exec(s);
  if (dm) {
    const latMin = Number(dm[3]);
    const lngMin = Number(dm[6]);
    if (latMin >= 60 || lngMin >= 60) return null;
    let lat = Number(dm[2]) + latMin / 60;
    let lng = Number(dm[5]) + lngMin / 60;
    if (dm[1].toUpperCase() === "S") lat = -lat;
    if (dm[4].toUpperCase() === "W") lng = -lng;
    return validPoint(lng, lat) ? [round7(lng), round7(lat)] : null;
  }
  const parts = s.includes(",") ? s.split(",") : s.split(/\s+/);
  if (parts.length !== 2) return null;
  const nums = parts.map((p) => p.replace(/\s+/g, ""));
  const num = /^-?(?:\d+(?:\.\d*)?|\.\d+)$/;
  if (!nums.every((n) => num.test(n))) return null;
  const [lat, lng] = nums.map(Number);
  return validPoint(lng, lat) ? [round7(lng), round7(lat)] : null;
}

function traitValue(raw: string, fieldType: ImportFieldType): string | number | boolean | undefined {
  if (raw === "") return undefined;
  if (fieldType === "number") {
    const n = Number(raw.replace(/[$,\s]/g, ""));
    return Number.isFinite(n) ? n : undefined;
  }
  if (fieldType === "boolean") {
    const v = raw.toLowerCase();
    if (["yes", "y", "true", "1"].includes(v)) return true;
    if (["no", "n", "false", "0"].includes(v)) return false;
    return undefined;
  }
  return raw;
}

// buildImport turns the data rows (the rows after the header) into the import request and
// the preview. The request holds only code, group, traits and point for each unit.
export function buildImport(
  rows: string[][],
  mapping: ImportMapping,
): { request: InventoryImportRequest; preview: ImportPreview } {
  const cell = (r: string[], col: number) => (r[col] ?? "").trim();
  const defs: ImportTraitDef[] = mapping.traits.map((t) => ({
    key: t.key || traitKey(t.label),
    label: t.label.trim(),
    fieldType: t.fieldType,
    options: t.source.kind === "choices" && t.fieldType === "select" ? t.source.choices.map(collapse).filter(Boolean) : [],
  }));
  const units: ImportUnit[] = [];
  const preview: ImportPreview = {
    total: 0,
    groups: [],
    skipped: [],
    unmatched: [],
    badGps: [],
    duplicateCodes: [],
    smallGroups: [],
    unitRows: [],
  };
  const matchers = mapping.traits.map((t) => (t.source.kind === "choices" ? choiceMatcher(t.source.choices) : null));
  const groupCounts = new Map<string, number>();
  const codeCounts = new Map<string, number>();

  rows.forEach((r, row) => {
    if (isBlankRow(r)) return;
    if (mapping.filter && cell(r, mapping.filter.col) !== mapping.filter.value) return;
    const raw = cell(r, mapping.codeCol);
    const code = extractCode(raw, mapping.leadingCode);
    if (code === "") {
      preview.skipped.push({ row, cell: raw, reason: "empty code" });
      return;
    }
    if (code.toLowerCase() === "test") {
      preview.skipped.push({ row, cell: raw, reason: "test row" });
      return;
    }
    const unit: ImportUnit = { code };

    let group = "";
    if (mapping.group.kind === "column") group = collapse(cell(r, mapping.group.col));
    else if (mapping.group.kind === "fromCode") group = groupFromCode(code);
    if (group !== "") {
      unit.group = group;
      groupCounts.set(group, (groupCounts.get(group) ?? 0) + 1);
    }

    const traits: Record<string, string | number | boolean> = {};
    mapping.traits.forEach((t, i) => {
      const def = defs[i];
      const src = cell(r, t.source.col);
      if (t.source.kind === "choices") {
        const hit = matchers[i]!(src);
        if (hit === null) preview.unmatched.push({ row, code, trait: def.label, cell: src });
        else traits[def.key] = hit;
        return;
      }
      const v = traitValue(src, t.fieldType);
      if (v === undefined) return;
      traits[def.key] = v;
      if (def.fieldType === "select" && typeof v === "string" && !def.options.includes(v)) def.options.push(v);
    });
    if (Object.keys(traits).length > 0) unit.traits = traits;

    if (mapping.gpsCol !== undefined) {
      const g = cell(r, mapping.gpsCol);
      if (g !== "") {
        const p = parseGps(g);
        if (p) unit.point = p;
        else preview.badGps.push({ row, code, cell: g });
      }
    }

    codeCounts.set(code, (codeCounts.get(code) ?? 0) + 1);
    units.push(unit);
    preview.unitRows.push(row);
  });

  preview.total = units.length;
  preview.groups = [...groupCounts].map(([name, count]) => ({ name, count }));
  preview.smallGroups = smallGroups(preview.groups);
  preview.duplicateCodes = [...codeCounts].filter(([, n]) => n > 1).map(([c]) => c);

  // A trait with no value in any unit is left out: the server refuses a select trait with
  // no choices, and an unused trait adds nothing.
  const used = new Set(units.flatMap((u) => Object.keys(u.traits ?? {})));
  const traitDefs = defs.filter((d) => used.has(d.key));
  const request: InventoryImportRequest =
    "rootId" in mapping.root
      ? { rootId: mapping.root.rootId, traitDefs, units }
      : {
          rootName: mapping.root.rootName.trim(),
          ...(mapping.root.rootSlug?.trim() ? { rootSlug: mapping.root.rootSlug.trim().toLowerCase() } : {}),
          traitDefs,
          units,
        };
  return { request, preview };
}

// ImportGuess is the wizard's first guess for a sheet. The admin can change every part.
export type ImportGuess = {
  codeCol: number;
  leadingCode: boolean;
  filterCol: number | null; // a "Type" column
  group: GroupSource; // a "Location" column, else from the code
  gpsCol: number | null; // a "GPS" column
};

// guessMapping reads the header and the data rows. The code column is the first column whose
// filled cells mostly look like "001 - Harbor Rd Top" (then the leading-code option is on);
// with no such column it is the first column. Columns are found by name, ignoring case.
export function guessMapping(header: string[], rows: string[][]): ImportGuess {
  const named = (name: string) => {
    const i = header.findIndex((h) => h.trim().toLowerCase() === name);
    return i < 0 ? null : i;
  };
  const location = named("location");
  return {
    ...guessCode(header, rows),
    filterCol: named("type"),
    group: location !== null ? { kind: "column", col: location } : { kind: "fromCode" },
    gpsCol: named("gps"),
  };
}

// guessCode finds the code column: the first column whose filled cells mostly look like
// "001 - Harbor Rd Top" (then the leading-code option is on), else the first column. The
// wizard runs it again on the FILTERED rows when the filter changes, because a sheet may mix
// kinds of places that use different codes.
export function guessCode(header: string[], rows: string[][]): { codeCol: number; leadingCode: boolean } {
  const width = Math.max(header.length, ...rows.map((r) => r.length), 0);
  for (let c = 0; c < width; c++) {
    const filled = rows.map((r) => (r[c] ?? "").trim()).filter((v) => v !== "");
    if (filled.length > 0 && filled.filter(hasLeadingCode).length * 2 > filled.length) return { codeCol: c, leadingCode: true };
  }
  return { codeCol: 0, leadingCode: false };
}

// traitValueCounts counts, for each trait of the request, how many units have each value. A
// choice trait lists its values in the order of its choices; other values follow in the order
// they appear. Yes/no values show as "Yes" and "No".
export function traitValueCounts(request: InventoryImportRequest): { label: string; values: { value: string; count: number }[] }[] {
  return request.traitDefs.map((d) => {
    const counts = new Map<string, number>();
    for (const o of d.options ?? []) counts.set(o, 0);
    for (const u of request.units) {
      const v = u.traits?.[d.key];
      if (v === undefined || v === null || v === "") continue;
      const text = v === true ? "Yes" : v === false ? "No" : String(v);
      counts.set(text, (counts.get(text) ?? 0) + 1);
    }
    return { label: d.label, values: [...counts].filter(([, n]) => n > 0).map(([value, count]) => ({ value, count })) };
  });
}
