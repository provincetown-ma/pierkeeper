import { useEffect, useRef, useState } from "react";
import type { components } from "@harbor/core";

type GLCode = components["schemas"]["GLCode"];

// Find-or-create combobox over the municipality's GL-code registry (finance spec
// decisions 6/7: strict registry, creation inline — never a detour to the Finances
// page). Used by the permit-type builder, the convenience-fee form, and (later)
// manual invoice lines. The parent owns the registry list + the create POST so each
// page controls flash/error handling.
export function GLCodeSelect(props: {
  id: string;
  codes: GLCode[];
  value: string | null; // gl code id
  onChange: (id: string | null, code: string) => void;
  onCreate: (code: string) => Promise<GLCode | null>;
  error?: string;
}) {
  const selected = props.codes.find((c) => c.id === props.value) ?? null;
  const [text, setText] = useState(selected?.code ?? "");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const synced = useRef<{ value: string | null; code?: string }>({ value: props.value, code: selected?.code });

  // Reflect an outside change of value (e.g. loading an existing permit type).
  useEffect(() => {
    const valueChanged = props.value !== synced.current.value;
    const selectedCodeLoaded =
      props.value !== null && synced.current.code === undefined && selected?.code !== undefined;
    if (valueChanged || selectedCodeLoaded) {
      synced.current = { value: props.value, code: selected?.code };
      setText(selected?.code ?? "");
    }
  }, [props.value, selected?.code]);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const q = text.trim().toLowerCase();
  const matches = props.codes.filter(
    (c) => c.active && (c.code.toLowerCase().includes(q) || c.description.toLowerCase().includes(q)),
  );
  // Exact-match check runs over the VISIBLE matches (active only): typing an inactive
  // code exactly therefore shows the Create row, and the server upsert reactivates it —
  // never a dead end.
  const exact = matches.find((c) => c.code.toLowerCase() === q);

  async function create() {
    if (busy || !text.trim()) return;
    setBusy(true);
    const created = await props.onCreate(text.trim());
    setBusy(false);
    if (created) {
      synced.current = { value: created.id, code: created.code };
      props.onChange(created.id, created.code);
      setText(created.code);
      setOpen(false);
    }
  }

  return (
    <div ref={rootRef} className="relative">
      <input
        id={props.id}
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        className={`w-full rounded-md border px-3 py-2 text-sm ${props.error ? "border-red-400" : "border-slate-300"}`}
        placeholder="Search or create a GL code…"
        value={text}
        onChange={(e) => {
          const next = e.target.value;
          setText(next);
          setOpen(true);
          // Once the visible text diverges from the selected registry entry, the
          // parent must no longer retain that entry's id. Otherwise a form can submit
          // a stale GL id while displaying unrelated text.
          if (props.value !== null && next !== selected?.code) {
            synced.current = { value: null, code: undefined };
            props.onChange(null, "");
          }
        }}
        onFocus={() => setOpen(true)}
        autoComplete="off"
      />
      {open && (
        <ul
          role="listbox"
          className="absolute z-20 mt-1 w-full max-h-56 overflow-auto rounded-md border border-slate-200 bg-white shadow-lg text-sm"
        >
          {matches.map((c) => (
            <li key={c.id} role="option" aria-selected={c.id === props.value}>
              <button
                type="button"
                className="w-full px-3 py-2 text-left hover:bg-slate-50"
                onClick={() => {
                  synced.current = { value: c.id, code: c.code };
                  props.onChange(c.id, c.code);
                  setText(c.code);
                  setOpen(false);
                }}
              >
                <span className="font-medium">{c.code}</span>
                {c.description && <span className="text-slate-500"> — {c.description}</span>}
              </button>
            </li>
          ))}
          {!exact && text.trim() !== "" && (
            <li role="option" aria-selected={false}>
              <button
                type="button"
                className="w-full px-3 py-2 text-left text-emerald-700 hover:bg-emerald-50"
                disabled={busy}
                onClick={() => void create()}
              >
                {busy ? "Creating…" : `Create "${text.trim()}"`}
              </button>
            </li>
          )}
          {matches.length === 0 && text.trim() === "" && (
            <li className="px-3 py-2 text-slate-400">No GL codes yet — type to create one.</li>
          )}
        </ul>
      )}
    </div>
  );
}
