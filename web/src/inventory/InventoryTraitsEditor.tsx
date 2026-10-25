import { useEffect, useState, type FormEvent } from "react";
import type { components, InventoryTraitDef, InventoryTree } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverField, serverMessage } from "../lib/apiCall";
import { useFormErrors, fieldBorder, FieldError } from "../lib/formErrors";
import { SaveButton } from "../ui/SaveButton";
import { traitKey } from "./admin";

type TraitInput = components["schemas"]["InventoryTraitDefInput"];
type FieldType = InventoryTraitDef["fieldType"];
const FIELD_TYPES: [FieldType, string][] = [
  ["text", "Text"],
  ["number", "Number"],
  ["select", "Choice"],
  ["boolean", "Yes / no"],
];

// One row of the editor. A saved trait keeps its key (units store values by key); a new one
// takes its key from the label. options is the comma-separated text of the input.
// uid is a local id that stays with the row when rows move or go away; it keys the React
// list and the error messages.
type Row = { uid: number; key: string; label: string; fieldType: FieldType; options: string; saved: boolean };

let nextUid = 1;
const newUid = () => nextUid++;

const splitCSV = (s: string): string[] => s.split(",").map((o) => o.trim()).filter(Boolean);

function toRows(defs: InventoryTraitDef[]): Row[] {
  return [...defs]
    .sort((a, b) => a.position - b.position)
    .map((d) => ({ uid: newUid(), key: d.key, label: d.label, fieldType: d.fieldType, options: (d.options ?? []).join(", "), saved: true }));
}

// toInput builds the request body. The server orders the traits as the list orders them.
function toInput(rows: Row[]): TraitInput[] {
  return rows.map((r) => ({
    key: r.saved ? r.key : traitKey(r.label),
    label: r.label.trim(),
    fieldType: r.fieldType,
    options: r.fieldType === "select" ? splitCSV(r.options) : [],
  }));
}

// InventoryTraitsEditor edits the trait schema of one tree: the typed properties its units
// carry ("Level: ground / middle / top"). It saves in place (convention #18). A refusal from
// the server (a removed trait still in use) shows at the trait list.
export function InventoryTraitsEditor({ tree, brand, onSaved }: { tree: InventoryTree; brand: string; onSaved: (t: InventoryTree) => void }) {
  const flash = useFlash();
  const fe = useFormErrors();
  const [rows, setRows] = useState<Row[]>(() => toRows(tree.traitDefs));
  const [saved, setSaved] = useState(() => JSON.stringify(toInput(toRows(tree.traitDefs))));
  const [busy, setBusy] = useState(false);

  const serverDefs = JSON.stringify(tree.traitDefs);
  useEffect(() => {
    const r = toRows(tree.traitDefs);
    setRows(r);
    setSaved(JSON.stringify(toInput(r)));
    // serverDefs stands for tree.traitDefs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverDefs]);

  const input = toInput(rows);
  const dirty = JSON.stringify(input) !== saved;

  const upd = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= rows.length) return;
    setRows((rs) => {
      const next = [...rs];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  };

  async function save(e: FormEvent) {
    e.preventDefault();
    fe.clearAll();
    const errs: Record<string, string> = {};
    const keys = new Set<string>();
    input.forEach((d, i) => {
      const u = rows[i].uid;
      if (!d.label) errs[`trait.${u}.label`] = "Give the trait a name.";
      else if (!d.key) errs[`trait.${u}.label`] = "Use at least one letter or digit.";
      else if (keys.has(d.key)) errs[`trait.${u}.label`] = "Two traits have the same name.";
      keys.add(d.key);
      if (d.fieldType === "select" && (d.options ?? []).length === 0) errs[`trait.${u}.options`] = "Add at least one choice.";
    });
    if (Object.keys(errs).length > 0) {
      fe.setErrors(errs);
      flash.error("Please fix the highlighted traits.");
      return;
    }
    setBusy(true);
    await apiCall(() => api.PUT("/admin/inventory/{rootId}/traits", { params: { path: { rootId: tree.root.id } }, body: { traitDefs: input } }), {
      flash,
      success: "Traits saved.",
      onSuccess: (t) => {
        setSaved(JSON.stringify(input));
        if (t) onSaved(t);
      },
      onError: (_status, err) => {
        if (serverField(err) === "traitDefs" || serverField(err) === "traits") {
          fe.setFieldError("traitDefs", serverMessage(err) ?? "Check the traits.");
          flash.error("The traits were not saved.");
          return true;
        }
        return false;
      },
    });
    setBusy(false);
  }

  return (
    <form onSubmit={save} aria-label="Traits" className="rounded-xl border bg-white p-4 space-y-3 text-sm">
      <p className="text-slate-500">
        Traits describe the places of this tree, for example "Level: ground, middle, top". People can filter by them when they choose a place.
      </p>
      <div role="list" aria-label="Trait list" className="space-y-2">
        <FieldError msg={fe.errors.traitDefs} />
        {rows.map((r, i) => (
          <div role="listitem" key={r.uid} className="rounded-lg border border-slate-200 p-2 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <input
                aria-label="Trait name"
                className={`min-w-0 flex-1 rounded-sm border px-2 py-1 ${fieldBorder(fe.errors[`trait.${r.uid}.label`])}`}
                placeholder="Trait name (e.g. Level)"
                value={r.label}
                onChange={(e) => {
                  fe.clearField(`trait.${r.uid}.label`);
                  upd(i, { label: e.target.value });
                }}
              />
              <select
                aria-label="Trait type"
                className="rounded-sm border border-slate-300 px-2 py-1"
                value={r.fieldType}
                onChange={(e) => upd(i, { fieldType: e.target.value as FieldType })}
              >
                {FIELD_TYPES.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
              <button type="button" aria-label={`Move ${r.label || "trait"} up`} onClick={() => move(i, -1)} className="px-1 text-slate-400 hover:text-slate-600">
                ↑
              </button>
              <button type="button" aria-label={`Move ${r.label || "trait"} down`} onClick={() => move(i, 1)} className="px-1 text-slate-400 hover:text-slate-600">
                ↓
              </button>
              <button
                type="button"
                onClick={() => {
                  fe.clearPrefix(`trait.${r.uid}.`);
                  setRows((rs) => rs.filter((x) => x.uid !== r.uid));
                }}
                className="text-xs text-red-600 hover:underline"
              >
                remove
              </button>
            </div>
            <FieldError msg={fe.errors[`trait.${r.uid}.label`]} />
            {r.fieldType === "select" && (
              <>
                <input
                  aria-label="Choices"
                  className={`w-full rounded-sm border px-2 py-1 ${fieldBorder(fe.errors[`trait.${r.uid}.options`])}`}
                  placeholder="Choices, comma-separated (e.g. Ground, Middle, Top)"
                  value={r.options}
                  onChange={(e) => {
                    fe.clearField(`trait.${r.uid}.options`);
                    upd(i, { options: e.target.value });
                  }}
                />
                <FieldError msg={fe.errors[`trait.${r.uid}.options`]} />
              </>
            )}
          </div>
        ))}
        {rows.length === 0 && <p className="text-xs text-slate-400">No traits yet.</p>}
      </div>
      <div className="flex items-center gap-3 border-t pt-3">
        <button
          type="button"
          className="text-sm hover:underline"
          style={{ color: brand }}
          onClick={() => setRows((rs) => [...rs, { uid: newUid(), key: "", label: "", fieldType: "text", options: "", saved: false }])}
        >
          + Add trait
        </button>
        <span className="ml-auto">
          <SaveButton dirty={dirty} busy={busy} size="sm" label="Save traits" />
        </span>
      </div>
    </form>
  );
}
