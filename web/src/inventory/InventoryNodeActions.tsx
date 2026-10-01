import { useState, type FormEvent, type ReactNode } from "react";
import type { InventoryBulkRow, InventoryNode, InventoryTraitDef } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverField, serverMessage } from "../lib/apiCall";
import { useFormErrors, fieldBorder, FieldError } from "../lib/formErrors";
import { formatDay } from "../lib/format";
import { ActionMenu, type ActionMenuOption } from "../ui/ActionMenu";
import { Button } from "../ui/Button";
import { codeAfter, heldUnitsUnder, moveTargets, nextCode, overlappingRows, rowForCode, topRetiredAncestor } from "./admin";
import { pathLabel } from "./tree";

type Step = "menu" | "addGroup" | "addUnits" | "duplicate" | "move" | "retire" | "delete";

// UnitRow is one row of the "Add units" form, as the person types it.
type UnitRow = { prefix: string; start: string; count: string; codeStart: string; traits: Record<string, string> };

const MAX_UNITS = 500;

// InventoryNodeActions is the action menu of one tree row: Add group · Add units · Duplicate ·
// Move to… · Retire/Restore · Delete. A choice that needs input opens a small form in place.
// Retiring a node with a held unit, and deleting, ask once more in words first.
export function InventoryNodeActions({
  node,
  nodes,
  isRoot,
  traitDefs = [],
  onClose,
  onChanged,
  onDeleted,
}: {
  node: InventoryNode;
  nodes: InventoryNode[];
  isRoot: boolean;
  // The trait defs of the tree. "Add units" offers the select traits for each row.
  traitDefs?: InventoryTraitDef[];
  onClose: () => void;
  // onChanged reloads the tree; selectId is a node to select after the reload.
  onChanged: (selectId?: string) => void;
  onDeleted: (node: InventoryNode) => void;
}) {
  const flash = useFlash();
  const fe = useFormErrors();
  const [step, setStep] = useState<Step>("menu");
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [rows, setRows] = useState<UnitRow[]>([]);
  const [parentId, setParentId] = useState("");

  const id = node.id;
  // run sends one request. A refusal that names a field of the open form shows under that
  // field; any other refusal shows in a flash.
  const run = async <T,>(fn: () => Promise<{ data?: T; error?: unknown; response: Response }>, success: string, after: (data?: T) => void) => {
    setBusy(true);
    await apiCall(fn, {
      flash,
      success,
      onSuccess: after,
      onError: (_status, err) => {
        const f = serverField(err);
        if (step === "addUnits" && f && ["start", "count", "prefix", "codeStart", "code", "traits"].includes(f)) {
          // A message "Row 2: …" names the row; otherwise it is the first row.
          const msg = serverMessage(err) ?? "Check this value.";
          const m = /^Row (\d+):\s*/.exec(msg);
          let row = m ? Number(m[1]) - 1 : 0;
          // A code clash with no row number: the row whose codes include the code.
          const named = !m && f === "code" ? /\bCode (\S+)/.exec(msg) : null;
          if (named) {
            const hit = rowForCode(
              rows.map((r) => ({ codeStart: r.codeStart, count: Number(r.count) })),
              named[1],
            );
            if (hit >= 0) row = hit;
          }
          const key = f === "code" ? "codeStart" : f;
          fe.setFieldError(`${key}-${row}`, m ? msg.slice(m[0].length) : msg);
          return true;
        }
        return false;
      },
    });
    setBusy(false);
  };

  // restore restores the node. While a group above it is retired, the node stays retired,
  // so the person must restore that group first (the server refuses it too).
  function restore() {
    const blocker = topRetiredAncestor(nodes, id);
    if (blocker) {
      flash.error(`Restore ${blocker.name} first; this place stays retired while its parent is retired.`);
      return;
    }
    void patchActive(true);
  }

  const patchActive = (active: boolean) =>
    run(
      () => api.PATCH("/admin/inventory/nodes/{id}", { params: { path: { id } }, body: { active } }),
      active ? `${node.name} is restored.` : `${node.name} is retired.`,
      () => {
        onClose();
        onChanged();
      },
    );

  const held = heldUnitsUnder(nodes, id);

  function choose(next: Step) {
    if (next === "retire" && held.length === 0) {
      void patchActive(false);
      return;
    }
    if (next === "duplicate") setName(`${node.name} copy`);
    if (next === "addGroup") setName("");
    if (next === "addUnits") setRows([{ prefix: "Slot ", start: "1", count: "10", codeStart: nextCode(nodes), traits: {} }]);
    setStep(next);
  }

  if (step === "menu") {
    const options: ActionMenuOption[] = [];
    if (node.kind === "group") {
      options.push(
        { label: "Add group", description: "Add a group (a rack, a row) under it.", tone: "neutral", onSelect: () => choose("addGroup") },
        { label: "Add units", description: "Add numbered units (slots, spaces) under it.", tone: "neutral", onSelect: () => choose("addUnits") },
      );
    }
    if (!isRoot) {
      options.push(
        { label: "Duplicate", description: "Copy it and everything under it, with no permits.", tone: "neutral", onSelect: () => choose("duplicate") },
        { label: "Move to…", description: "Put it under a different group.", tone: "neutral", onSelect: () => choose("move") },
      );
    }
    options.push(
      node.active
        ? { label: "Retire", description: "Stop selling it. Permits on it stay valid.", tone: "danger", onSelect: () => choose("retire") }
        : { label: "Restore", description: "Sell it again.", tone: "neutral", onSelect: restore },
      { label: "Delete", description: "Remove it for good. Only when nothing uses it.", tone: "danger", onSelect: () => choose("delete") },
    );
    return (
      <ActionMenu
        label={`Actions for ${node.name}`}
        question={`What do you want to do with ${node.name}?`}
        options={options}
        dismissLabel="Close"
        onDismiss={onClose}
        busy={busy}
      />
    );
  }

  if (step === "retire") {
    const lines = held.map(
      (u) => `${pathLabel(nodes, u.id)}: held by ${u.holder!.name}${u.holder!.periodEnd ? ` until ${formatDay(u.holder!.periodEnd)}` : ""}`,
    );
    return (
      <ActionMenu
        label={`Retire ${node.name}`}
        question={held.length === 1 && node.kind === "unit" ? `${node.name} has a permit holder. Retire it?` : `${held.length} units under ${node.name} have permit holders. Retire it?`}
        lines={lines}
        note="The permits stay valid until they end. Nobody can choose the place while it is retired."
        options={[{ label: "Retire it", description: "Stop selling it now.", tone: "danger", onSelect: () => void patchActive(false) }]}
        dismissLabel="Keep it"
        onDismiss={onClose}
        busy={busy}
      />
    );
  }

  if (step === "delete") {
    return (
      <ActionMenu
        label={`Delete ${node.name}`}
        question={node.kind === "group" ? `Delete ${node.name} and everything under it?` : `Delete ${node.name}?`}
        note="You cannot undo this. If a permit, an application or a permit type uses it, retire it instead."
        options={[
          {
            label: "Delete it",
            description: "Remove it for good.",
            tone: "danger",
            onSelect: () =>
              void run(
                () => api.DELETE("/admin/inventory/nodes/{id}", { params: { path: { id } } }),
                `${node.name} is deleted.`,
                () => onDeleted(node),
              ),
          },
        ]}
        dismissLabel="Keep it"
        onDismiss={onClose}
        busy={busy}
      />
    );
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (step === "addGroup") {
      if (!name.trim()) return flash.error("Give the group a name.");
      await run(
        () => api.POST("/admin/inventory/nodes", { body: { parentId: id, kind: "group", name: name.trim() } }),
        "Group added.",
        (n) => {
          onClose();
          onChanged(n?.id);
        },
      );
    } else if (step === "addUnits") {
      fe.clearAll();
      const errs: Record<string, string> = {};
      const body: InventoryBulkRow[] = rows.map((r, i) => {
        const s = Number(r.start);
        const c = Number(r.count);
        if (r.start.trim() === "" || !Number.isInteger(s) || s < 0) errs[`start-${i}`] = "Start at 0 or more.";
        if (r.count.trim() === "" || !Number.isInteger(c) || c < 1 || c > MAX_UNITS) errs[`count-${i}`] = "Add between 1 and 500 units at a time.";
        if (r.codeStart.trim() !== "" && !/^\d+$/.test(r.codeStart.trim())) errs[`codeStart-${i}`] = "Use digits only, like 097.";
        const traits = Object.fromEntries(Object.entries(r.traits).filter(([, v]) => v !== ""));
        const row: InventoryBulkRow = { prefix: r.prefix, start: s, count: c };
        if (r.codeStart.trim() !== "") row.codeStart = r.codeStart.trim();
        if (Object.keys(traits).length > 0) row.traits = traits;
        return row;
      });
      overlappingRows(rows.map((r) => ({ codeStart: r.codeStart, count: Number(r.count) }))).forEach((earlier, i) => {
        errs[`codeStart-${i}`] ??= `These codes overlap the codes of row ${earlier + 1}.`;
      });
      const total = body.reduce((t, r) => t + (Number.isInteger(r.count) ? r.count : 0), 0);
      if (Object.keys(errs).length === 0 && total > MAX_UNITS) errs[`count-${rows.length - 1}`] = `Add at most 500 units at a time. These rows add ${total}.`;
      if (Object.keys(errs).length > 0) {
        fe.setErrors(errs);
        return;
      }
      await run(
        () => api.POST("/admin/inventory/nodes/bulk", { body: { parentId: id, rows: body } }),
        `${total} unit${total === 1 ? "" : "s"} added.`,
        () => {
          onClose();
          onChanged();
        },
      );
    } else if (step === "duplicate") {
      if (!name.trim()) return flash.error("Give the copy a name.");
      await run(
        () => api.POST("/admin/inventory/nodes/{id}/duplicate", { params: { path: { id } }, body: { name: name.trim() } }),
        `${name.trim()} added.`,
        (n) => {
          onClose();
          onChanged(n?.id);
        },
      );
    } else if (step === "move") {
      if (!parentId) return flash.error("Choose a group.");
      await run(
        () => api.PATCH("/admin/inventory/nodes/{id}", { params: { path: { id } }, body: { parentId } }),
        `${node.name} is moved.`,
        () => {
          onClose();
          onChanged(id);
        },
      );
    }
  }

  const titles: Record<string, string> = {
    addGroup: `Add a group under ${node.name}`,
    addUnits: `Add units under ${node.name}`,
    duplicate: `Duplicate ${node.name}`,
    move: `Move ${node.name}`,
  };
  const input = "w-full rounded border px-2 py-1";
  const plain = `${input} border-slate-300`;
  let fields: ReactNode = null;
  if (step === "addGroup" || step === "duplicate") {
    fields = (
      <label className="block">
        <span className="block text-slate-600 mb-1">{step === "duplicate" ? "Name of the copy" : "Group name"}</span>
        <input autoFocus className={plain} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
    );
  } else if (step === "addUnits") {
    const selects = traitDefs.filter((d) => d.fieldType === "select").sort((a, b) => a.position - b.position);
    const setRow = (i: number, patch: Partial<UnitRow>) => setRows((cur) => cur.map((r, j) => (j === i ? { ...r, ...patch } : r)));
    const box = (key: string) => `${input} ${fieldBorder(fe.errors[key])}`;
    // addRow starts a new row after the last one: the next codes and the next numbers.
    const addRow = () =>
      setRows((cur) => {
        const last = cur[cur.length - 1];
        const lastCount = Number(last.count) || 0;
        return [
          ...cur,
          {
            prefix: last.prefix,
            start: "1",
            count: last.count,
            codeStart: last.codeStart.trim() !== "" ? codeAfter(last.codeStart, lastCount) : "",
            traits: {},
          },
        ];
      });
    fields = (
      <div className="space-y-3">
        {rows.map((r, i) => {
          const p = r.prefix.trim() || "Slot";
          const first = Number(r.start) || 0;
          const last = first + Math.max(Number(r.count) || 1, 1) - 1;
          const lastCode = r.codeStart.trim() !== "" ? codeAfter(r.codeStart, Math.max(Number(r.count) || 1, 1) - 1) : "";
          return (
            <fieldset key={i} className="rounded border border-slate-200 bg-white p-2">
              <legend className="px-1 text-xs font-medium text-slate-600">Row {i + 1}</legend>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <label className="block">
                  <span className="block text-slate-600 mb-1">Name prefix</span>
                  <input autoFocus={i === 0} className={box(`prefix-${i}`)} value={r.prefix} onChange={(e) => { fe.clearField(`prefix-${i}`); setRow(i, { prefix: e.target.value }); }} />
                  <FieldError msg={fe.errors[`prefix-${i}`]} />
                </label>
                <label className="block">
                  <span className="block text-slate-600 mb-1">First number</span>
                  <input type="number" min={0} className={box(`start-${i}`)} value={r.start} onChange={(e) => { fe.clearField(`start-${i}`); setRow(i, { start: e.target.value }); }} />
                  <FieldError msg={fe.errors[`start-${i}`]} />
                </label>
                <label className="block">
                  <span className="block text-slate-600 mb-1">How many</span>
                  <input type="number" min={1} max={MAX_UNITS} className={box(`count-${i}`)} value={r.count} onChange={(e) => { fe.clearField(`count-${i}`); setRow(i, { count: e.target.value }); }} />
                  <FieldError msg={fe.errors[`count-${i}`]} />
                </label>
                <label className="block">
                  <span className="block text-slate-600 mb-1">First code</span>
                  <input inputMode="numeric" placeholder="none" className={box(`codeStart-${i}`)} value={r.codeStart} onChange={(e) => { fe.clearField(`codeStart-${i}`); setRow(i, { codeStart: e.target.value }); }} />
                  <FieldError msg={fe.errors[`codeStart-${i}`]} />
                </label>
                {selects.map((d) => (
                  <label key={d.key} className="block">
                    <span className="block text-slate-600 mb-1">{d.label}</span>
                    <select className={plain} value={r.traits[d.key] ?? ""} onChange={(e) => setRow(i, { traits: { ...r.traits, [d.key]: e.target.value } })}>
                      <option value="">—</option>
                      {(d.options ?? []).map((o) => (
                        <option key={o} value={o}>
                          {o}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
              <FieldError msg={fe.errors[`traits-${i}`]} />
              <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500">
                <span>
                  "{p} {first}" to "{p} {last}"{lastCode !== "" && ` · codes ${r.codeStart.trim()} to ${lastCode}`}
                </span>
                {rows.length > 1 && (
                  <button type="button" className="text-slate-500 hover:text-red-600" aria-label={`Remove row ${i + 1}`} onClick={() => { fe.clearAll(); setRows((cur) => cur.filter((_, j) => j !== i)); }}>
                    Remove
                  </button>
                )}
              </div>
            </fieldset>
          );
        })}
        <button type="button" className="text-sm underline text-slate-700" onClick={addRow}>
          + Add another row
        </button>
      </div>
    );
  } else if (step === "move") {
    const targets = moveTargets(nodes, node);
    fields = (
      <label className="block">
        <span className="block text-slate-600 mb-1">New parent group</span>
        <select autoFocus className={plain} value={parentId} onChange={(e) => setParentId(e.target.value)}>
          <option value="">Choose a group…</option>
          {targets.map((t) => (
            <option key={t.id} value={t.id}>
              {pathLabel(nodes, t.id)}
            </option>
          ))}
        </select>
      </label>
    );
  }

  return (
    <form noValidate onSubmit={submit} aria-label={titles[step]} className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2 text-sm">
      <div className="font-medium text-slate-800">{titles[step]}</div>
      {fields}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy}>
          {busy ? "Saving…" : step === "move" ? "Move" : step === "duplicate" ? "Duplicate" : "Add"}
        </Button>
        <Button type="button" size="sm" variant="secondary" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
