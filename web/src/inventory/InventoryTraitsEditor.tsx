import { useCallback, useEffect, useRef, useState } from "react";
import type { components, InventoryTraitDef, InventoryTree } from "@harbor/core";
import { api } from "../auth/csrf";
import { serverField, serverMessage } from "../lib/apiCall";
import { useFormErrors, fieldBorder, FieldError } from "../lib/formErrors";
import { useAutosave } from "../lib/useAutosave";
import { SaveStatus } from "../ui/SaveStatus";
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
// carry ("Level: ground / middle / top"). Edits autosave in place. A refusal from the
// server (for example a removed trait still in use) shows at the trait list.
export function InventoryTraitsEditor({ tree, brand, onSaved }: { tree: InventoryTree; brand: string; onSaved: (t: InventoryTree) => void }) {
  const fe = useFormErrors();
  const { clearAll, setErrors, setFieldError } = fe;
  const initialRows = toRows(tree.traitDefs);
  const [rows, setRows] = useState<Row[]>(initialRows);
  const rowsRef = useRef<Row[]>(initialRows);
  const savedRef = useRef(JSON.stringify(toInput(initialRows)));
  const prevRootId = useRef(tree.root.id);

  const collectErrors = useCallback((rs: Row[]): Record<string, string> => {
    const input = toInput(rs);
    const errs: Record<string, string> = {};
    const keys = new Set<string>();
    input.forEach((d, i) => {
      const u = rs[i].uid;
      if (!d.label) errs[`trait.${u}.label`] = "Give the trait a name.";
      else if (!d.key) errs[`trait.${u}.label`] = "Use at least one letter or digit.";
      else if (keys.has(d.key)) errs[`trait.${u}.label`] = "Two traits have the same name.";
      keys.add(d.key);
      if (d.fieldType === "select" && (d.options ?? []).length === 0) errs[`trait.${u}.options`] = "Add at least one choice.";
    });
    return errs;
  }, []);

  const validateTraits = useCallback((): boolean => {
    const errs = collectErrors(rowsRef.current);
    if (Object.keys(errs).length > 0) {
      setErrors(errs);
      return false;
    }
    return true;
  }, [collectErrors, setErrors]);

  const saveTraits = useCallback(async () => {
    const currentRows = rowsRef.current;
    const input = toInput(currentRows);
    const serialized = JSON.stringify(input);
    if (serialized === savedRef.current) return { ok: true };

    const res = await api.PUT("/admin/inventory/{rootId}/traits", {
      params: { path: { rootId: tree.root.id } },
      body: { traitDefs: input },
    });
    if (!res.response.ok) {
      const msg = serverMessage(res.error) ?? "Could not save traits.";
      if (serverField(res.error) === "traitDefs" || serverField(res.error) === "traits") {
        setFieldError("traitDefs", msg);
        return { ok: false, error: "Could not save traits." };
      }
      return { ok: false, error: msg };
    }

    const savedKeyByUid = new Map(
      currentRows.map((r) => [r.uid, r.saved ? r.key : traitKey(r.label)]),
    );
    const mergedRows = rowsRef.current.map((r) =>
      savedKeyByUid.has(r.uid) ? { ...r, key: savedKeyByUid.get(r.uid)!, saved: true } : r,
    );
    rowsRef.current = mergedRows;
    setRows(mergedRows);
    savedRef.current = serialized;
    if (res.data) onSaved(res.data);
    return { ok: true };
  }, [onSaved, setFieldError, tree.root.id]);

  const autosave = useAutosave({
    save: saveTraits,
    validate: validateTraits,
  });
  const { reset: resetAutosave } = autosave;

  const serverDefs = JSON.stringify(tree.traitDefs);
  useEffect(() => {
    const rootChanged = prevRootId.current !== tree.root.id;
    const nextRows = toRows(tree.traitDefs);
    const nextSerialized = JSON.stringify(toInput(nextRows));
    if (!rootChanged && nextSerialized === savedRef.current) return;
    const hasUnsaved = JSON.stringify(toInput(rowsRef.current)) !== savedRef.current;
    prevRootId.current = tree.root.id;
    savedRef.current = nextSerialized;
    if (rootChanged || !hasUnsaved) {
      rowsRef.current = nextRows;
      setRows(nextRows);
      clearAll();
    }
    if (rootChanged) resetAutosave();
    // serverDefs stands for tree.traitDefs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverDefs, tree.root.id, clearAll, resetAutosave]);

  const upd = (i: number, patch: Partial<Row>) => {
    const next = rowsRef.current.map((r, j) => (j === i ? { ...r, ...patch } : r));
    rowsRef.current = next;
    setRows(next);
    return next;
  };

  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= rowsRef.current.length) return;
    const next = [...rowsRef.current];
    [next[i], next[j]] = [next[j], next[i]];
    rowsRef.current = next;
    setRows(next);
    fe.clearField("traitDefs");
    void autosave.saveNow();
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void autosave.flush();
      }}
      aria-label="Traits"
      className="rounded-xl border bg-white p-4 space-y-3 text-sm"
    >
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
                  const val = e.target.value;
                  fe.clearField("traitDefs");
                  upd(i, { label: val });
                  if (!val.trim()) {
                    fe.setFieldError(`trait.${r.uid}.label`, "Give the trait a name.");
                    return;
                  }
                  if (!r.saved && !traitKey(val)) {
                    fe.setFieldError(`trait.${r.uid}.label`, "Use at least one letter or digit.");
                    return;
                  }
                  fe.clearField(`trait.${r.uid}.label`);
                  autosave.schedule();
                }}
                onBlur={() => void autosave.flush()}
              />
              <select
                aria-label="Trait type"
                className="rounded-sm border border-slate-300 px-2 py-1"
                value={r.fieldType}
                onChange={(e) => {
                  const nextType = e.target.value as FieldType;
                  fe.clearField("traitDefs");
                  const next = upd(i, { fieldType: nextType });
                  if (nextType === "select" && splitCSV(next[i].options).length === 0) return;
                  fe.clearField(`trait.${r.uid}.options`);
                  void autosave.saveNow();
                }}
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
                  fe.clearField("traitDefs");
                  const next = rowsRef.current.filter((x) => x.uid !== r.uid);
                  rowsRef.current = next;
                  setRows(next);
                  if (JSON.stringify(toInput(next)) !== savedRef.current) {
                    void autosave.saveNow();
                  } else if (autosave.status === "pending" || autosave.status === "error") {
                    autosave.reset();
                  }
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
                    const val = e.target.value;
                    fe.clearField("traitDefs");
                    upd(i, { options: val });
                    if (splitCSV(val).length === 0) {
                      fe.setFieldError(`trait.${r.uid}.options`, "Add at least one choice.");
                      return;
                    }
                    fe.clearField(`trait.${r.uid}.options`);
                    autosave.schedule();
                  }}
                  onBlur={() => void autosave.flush()}
                />
                <FieldError msg={fe.errors[`trait.${r.uid}.options`]} />
              </>
            )}
          </div>
        ))}
        {rows.length === 0 && <p className="text-xs text-slate-400">No traits yet.</p>}
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t pt-3">
        <button
          type="button"
          className="text-sm hover:underline"
          style={{ color: brand }}
          onClick={() => {
            const next = [...rowsRef.current, { uid: newUid(), key: "", label: "", fieldType: "text" as FieldType, options: "", saved: false }];
            rowsRef.current = next;
            setRows(next);
          }}
        >
          + Add trait
        </button>
        <span className="ml-auto">
          <SaveStatus status={autosave.status} error={autosave.error} onRetry={() => void autosave.retry()} />
        </span>
      </div>
    </form>
  );
}
