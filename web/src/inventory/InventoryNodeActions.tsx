import { useState, type FormEvent, type ReactNode } from "react";
import type { InventoryBulkRow, InventoryNode, InventoryTraitDef } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverField, serverMessage } from "../lib/apiCall";
import { useFormErrors, fieldBorder, FieldError } from "../lib/formErrors";
import { formatDay } from "../lib/format";
import { ActionMenu, type ActionMenuOption } from "../ui/ActionMenu";
import { Button } from "../ui/Button";
import { capacityBody, chainCodes, codeAfter, codePreview, heldUnitsUnder, moveTargets, nextCode, overlappingRows, rowForCode, topRetiredAncestor, type CapacityValue } from "./admin";
import { CapacityField } from "./CapacityField";
import { pathLabel , canShareLocation } from "./tree";

export type ActionStep = "menu" | "addGroup" | "addUnits" | "duplicate" | "move" | "retire" | "delete";
type Step = ActionStep;

// UnitRow is one row of the "Add places" form, as the person types it. codeEdited is true
// once the person types the first code; until then the code follows the row above.
type UnitRow = { prefix: string; start: string; count: string; codeStart: string; codeEdited: boolean; traits: Record<string, string> };

const MAX_UNITS = 500;

// firstRows is the "Add places" form when it opens: one row of 10 places from the next free
// code. A tree with no numeric code yet starts with names open ("Slot 1", …) and no code.
function firstRows(nodes: InventoryNode[]): { rows: UnitRow[]; names: boolean } {
  const code = nextCode(nodes);
  return { rows: [{ prefix: "Slot ", start: "1", count: "10", codeStart: code, codeEdited: false, traits: {} }], names: code === "" };
}

// placesWord is "1 place" or "N places".
const placesWord = (n: number) => `${n} place${n === 1 ? "" : "s"}`;

// InventoryNodeActions is the action panel of one tree row. From the "⋯" menu it offers the
// rarer actions: Add group · Duplicate · Move to… · Retire/Restore · Delete (and Add places on
// the root). The row's visible buttons open "Add places" or "Add location" straight away
// (initialStep). A choice that needs input opens a small form in place. Retiring a node with
// a held place, and deleting, ask once more in words first.
export function InventoryNodeActions({
  node,
  nodes,
  isRoot,
  traitDefs = [],
  initialStep = "menu",
  onClose,
  onChanged,
  onDeleted,
}: {
  node: InventoryNode;
  nodes: InventoryNode[];
  isRoot: boolean;
  // The trait defs of the tree. "Add places" offers the select traits for each row.
  traitDefs?: InventoryTraitDef[];
  // initialStep opens a form at once instead of the menu.
  initialStep?: Step;
  onClose: () => void;
  // onChanged reloads the tree; selectId is a node to select after the reload.
  onChanged: (selectId?: string) => void;
  onDeleted: (node: InventoryNode) => void;
}) {
  const flash = useFlash();
  const fe = useFormErrors();
  const [step, setStep] = useState<Step>(initialStep);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [first] = useState(() => firstRows(nodes));
  const [rows, setRows] = useState<UnitRow[]>(first.rows);
  // names is true when the "Give them names too" part is open. Closed, no names are sent
  // and each place is named by its code.
  const [names, setNames] = useState(first.names);
  const [parentId, setParentId] = useState("");
  // A new location under the root is a group of numbered places (a rack), or one shared
  // place (a beach) that holds many permits itself.
  const [locationKind, setLocationKind] = useState<"group" | "shared">("group");
  const [sharedCapacity, setSharedCapacity] = useState<CapacityValue>({ mode: "unlimited", count: "" });
  // The quantity of each place the "Add places" form makes.
  const [eachCapacity, setEachCapacity] = useState<CapacityValue>({ mode: "one", count: "" });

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
        if (f === "capacity" && (step === "addUnits" || step === "addGroup")) {
          fe.setFieldError("capacity", (serverMessage(err) ?? "Check this value.").replace(/^Row \d+:\s*/, ""));
          return true;
        }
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
          // A missing name shows under the code when the name fields are closed.
          const key = f === "code" || (f === "prefix" && !names) ? "codeStart" : f;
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

  const patchShares = (sharesLocation: boolean) =>
    run(
      () => api.PATCH("/admin/inventory/nodes/{id}", { params: { path: { id } }, body: { sharesLocation } }),
      sharesLocation ? `The places in ${node.name} now use its GPS.` : `${node.name} no longer shares its GPS.`,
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
    if (next === "addUnits") {
      const f = firstRows(nodes);
      setRows(f.rows);
      setNames(f.names);
    }
    setStep(next);
  }

  if (step === "menu") {
    const options: ActionMenuOption[] = [];
    if (node.kind === "group") {
      // The row shows "+ Add location" on the root and "+ Add places" on other groups, so
      // the menu offers the other one.
      options.push(
        isRoot
          ? { label: "Add places", description: "Add numbered places (slots, spaces) straight under it.", tone: "neutral", onSelect: () => choose("addUnits") }
          : { label: "Add group", description: "Add a group (a rack, a row) under it.", tone: "neutral", onSelect: () => choose("addGroup") },
      );
    }
    if (!isRoot) {
      options.push(
        { label: "Duplicate", description: "Copy it and everything under it, with no permits.", tone: "neutral", onSelect: () => choose("duplicate") },
        { label: "Move to…", description: "Put it under a different group.", tone: "neutral", onSelect: () => choose("move") },
      );
    }
    if (canShareLocation(node)) {
      options.push(
        node.sharesLocation
          ? { label: "Stop sharing GPS", description: "The places inside keep no location of their own again.", tone: "neutral", onSelect: () => void patchShares(false) }
          : { label: "Spots inherit this location's GPS", description: "Every place inside uses this location's point. Clears their \u201cGPS missing\u201d.", tone: "neutral", onSelect: () => void patchShares(true) },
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
      (u) =>
        u.holder
          ? `${pathLabel(nodes, u.id)}: held by ${u.holder.name}${u.holder.periodEnd ? ` until ${formatDay(u.holder.periodEnd)}` : ""}`
          : // A shared place has many holders; the line gives the count.
            `${pathLabel(nodes, u.id)}: ${u.heldCount} active permit${u.heldCount === 1 ? "" : "s"}`,
    );
    return (
      <ActionMenu
        label={`Retire ${node.name}`}
        question={held.length === 1 && node.kind === "unit" ? `${node.name} has a permit holder. Retire it?` : `${held.length} places under ${node.name} have permit holders. Retire it?`}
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
      if (!name.trim()) return flash.error(isRoot ? "Give the location a name." : "Give the group a name.");
      if (isRoot && locationKind === "shared") {
        // One shared place: a unit straight under the root, with its own quantity.
        fe.clearAll();
        const cap = capacityBody(sharedCapacity);
        if (cap.error) return fe.setFieldError("capacity", cap.error);
        await run(
          () => api.POST("/admin/inventory/nodes", { body: { parentId: id, kind: "unit", name: name.trim(), capacity: cap.capacity, unlimited: cap.unlimited } }),
          "Location added. It is open for permits.",
          (n) => {
            onClose();
            onChanged(n?.id);
          },
        );
        return;
      }
      await run(
        () => api.POST("/admin/inventory/nodes", { body: { parentId: id, kind: "group", name: name.trim() } }),
        isRoot ? "Location added." : "Group added.",
        (n) => {
          onClose();
          onChanged(n?.id);
        },
      );
    } else if (step === "addUnits") {
      fe.clearAll();
      const errs: Record<string, string> = {};
      const each = capacityBody(eachCapacity);
      if (each.error) errs.capacity = each.error;
      const body: InventoryBulkRow[] = rows.map((r, i) => {
        const s = Number(r.start);
        const c = Number(r.count);
        if (names && (r.start.trim() === "" || !Number.isInteger(s) || s < 0)) errs[`start-${i}`] = "Start at 0 or more.";
        if (r.count.trim() === "" || !Number.isInteger(c) || c < 1 || c > MAX_UNITS) errs[`count-${i}`] = "Add between 1 and 500 places at a time.";
        if (r.codeStart.trim() !== "" && !/^\d+$/.test(r.codeStart.trim())) errs[`codeStart-${i}`] = "Use digits only, like 097.";
        else if (r.codeStart.trim() === "" && (!names || r.prefix.trim() === "")) errs[`codeStart-${i}`] = "Give a code start or a name.";
        const traits = Object.fromEntries(Object.entries(r.traits).filter(([, v]) => v !== ""));
        // With the names closed, the row sends no prefix: the server names each place by its code.
        const row: InventoryBulkRow = names ? { prefix: r.prefix, start: s, count: c } : { count: c };
        if (r.codeStart.trim() !== "") row.codeStart = r.codeStart.trim();
        if (Object.keys(traits).length > 0) row.traits = traits;
        // A place that holds one permit is the server's default: send a quantity only for more.
        if (eachCapacity.mode !== "one" && !each.error) {
          row.capacity = each.capacity;
          row.unlimited = each.unlimited;
        }
        return row;
      });
      overlappingRows(rows.map((r) => ({ codeStart: r.codeStart, count: Number(r.count) }))).forEach((earlier, i) => {
        errs[`codeStart-${i}`] ??= `These codes overlap the codes of row ${earlier + 1}.`;
      });
      const total = body.reduce((t, r) => t + (Number.isInteger(r.count) ? r.count : 0), 0);
      if (Object.keys(errs).length === 0 && total > MAX_UNITS) errs[`count-${rows.length - 1}`] = `Add at most 500 places at a time. These rows add ${total}.`;
      if (Object.keys(errs).length > 0) {
        fe.setErrors(errs);
        return;
      }
      await run(
        () => api.POST("/admin/inventory/nodes/bulk", { body: { parentId: id, rows: body } }),
        `${placesWord(total)} added.`,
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
    addGroup: isRoot ? `Add a location under ${node.name}` : `Add a group under ${node.name}`,
    addUnits: `Add places to ${node.name}`,
    duplicate: `Duplicate ${node.name}`,
    move: `Move ${node.name}`,
  };
  const input = "w-full rounded-sm border px-2 py-1";
  const plain = `${input} border-slate-300`;
  let fields: ReactNode = null;
  let submitLabel = step === "move" ? "Move" : step === "duplicate" ? "Duplicate" : "Add";
  if (step === "addGroup" || step === "duplicate") {
    const nameField = (
      <label className="block">
        <span className="block text-slate-600 mb-1">{step === "duplicate" ? "Name of the copy" : isRoot ? "Location name" : "Group name"}</span>
        <input autoFocus className={plain} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
    );
    // A location under the root: numbered places, or one shared place that is open for
    // permits as soon as it is added.
    const choice = (kind: "group" | "shared", title: string, text: string) => (
      <label className="flex items-start gap-2">
        <input type="radio" name="locationKind" className="mt-1" checked={locationKind === kind} onChange={() => { fe.clearAll(); setLocationKind(kind); }} />
        <span>
          <span className="font-medium text-slate-800">{title}</span>
          <span className="block text-xs text-slate-500">{text}</span>
        </span>
      </label>
    );
    fields =
      step === "addGroup" && isRoot ? (
        <div className="space-y-2">
          {nameField}
          <fieldset className="space-y-1.5">
            <legend className="text-slate-600 mb-1">What is it?</legend>
            {choice("group", "It has numbered places", "A rack, a dock, a parking lot. Each place holds its own permit. You add the places next.")}
            {choice("shared", "It is one shared place", "A beach, a field. Many permits for the same spot, and no place is better than another.")}
          </fieldset>
          {locationKind === "shared" && (
            <CapacityField id="inv-location-capacity" value={sharedCapacity} onChange={(v) => { fe.clearField("capacity"); setSharedCapacity(v); }} error={fe.errors.capacity} label="Permits it holds" />
          )}
        </div>
      ) : (
        nameField
      );
  } else if (step === "addUnits") {
    const selects = traitDefs.filter((d) => d.fieldType === "select").sort((a, b) => a.position - b.position);
    // setRow changes one row, then lets the rows below it follow its codes.
    const setRow = (i: number, patch: Partial<UnitRow>) => setRows((cur) => chainCodes(cur.map((r, j) => (j === i ? { ...r, ...patch } : r))));
    // Every field of a row has the same height (h-8), so the row reads as one line.
    const box = (key: string) => `${input} h-8 min-w-0 ${fieldBorder(fe.errors[key])}`;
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
            codeEdited: false,
            traits: {},
          },
        ];
      });
    const total = rows.reduce((t, r) => {
      const c = Number(r.count);
      return t + (Number.isInteger(c) && c > 0 ? c : 0);
    }, 0);
    submitLabel = `Add ${placesWord(total)}`;
    const traitWords = selects.map((d) => d.label.toLowerCase());
    // One grid for the label row and every row, so each label sits over its input and never
    // wraps: How many · Codes from · [Name prefix · Start number] · each select trait ·
    // [preview] · remove. The widths fit the tree panel (about 430px inside the form at
    // 1280px). Nothing is cut:
    // - names closed, at most one select trait: the preview sits in the row;
    // - otherwise the preview is a sentence on its own line under the row;
    // - names open with two or more select traits: the selects also move to their own line
    //   under the fields, each saying its name in its empty choice.
    const inlinePreview = !names && selects.length <= 1;
    const traitsBelow = names && selects.length >= 2;
    const cols = [
      "4rem",
      "4.5rem",
      ...(names ? ["4.5rem", "3.5rem"] : []),
      ...(traitsBelow ? [] : selects.map(() => "minmax(6rem, 7rem)")),
      ...(inlinePreview ? ["minmax(0, 1fr)"] : []),
      "1.25rem",
    ].join(" ");
    const head = "truncate whitespace-nowrap text-xs font-medium text-slate-600";
    fields = (
      <div className="space-y-2">
        {traitWords.length > 0 && (
          <p className="text-slate-600">
            Each row adds places with one {traitWords.join(" and one ")}. Use a row per{" "}
            {traitWords.length === 1 ? traitWords[0] : "mix"}.
          </p>
        )}
        <div className="overflow-x-auto">
          <div className="grid items-center gap-x-1.5 gap-y-1" style={{ gridTemplateColumns: cols }}>
            <span className={head} aria-hidden="true">How many</span>
            <span className={head} aria-hidden="true">Codes from</span>
            {names && (
              <>
                <span className={head} aria-hidden="true">Name prefix</span>
                <span className={head} aria-hidden="true" title="Start number">Start</span>
              </>
            )}
            {!traitsBelow &&
              selects.map((d) => (
                <span key={d.key} className={head} aria-hidden="true">
                  {d.label}
                </span>
              ))}
            {inlinePreview && <span className={head} aria-hidden="true">Makes</span>}
            <span aria-hidden="true" />
            {rows.map((r, i) => {
              const count = Number(r.count);
              const codes = codePreview(r.codeStart, count);
              // The preview on its own line is a sentence:
              // "Makes 241 · 242 · 243 — named Slot 1 to Slot 3".
              let line = "";
              if (!inlinePreview && Number.isInteger(count) && count >= 1) {
                const p = names ? r.prefix.trim() : "";
                let named = "";
                if (p !== "") {
                  const sep = /[\p{L}\p{N}]$/u.test(p) ? " " : "";
                  const s0 = Number(r.start) || 0;
                  named = count === 1 ? `${p}${sep}${s0}` : `${p}${sep}${s0} to ${p}${sep}${s0 + count - 1}`;
                }
                if (codes !== "" && named !== "") line = `Makes ${codes} — named ${named}`;
                else if (codes !== "") line = `Makes ${codes}`;
                else if (named !== "") line = `Makes ${named}`;
              }
              // traitSelect is the choice of one select trait for this row. Below the fields,
              // its empty choice names the trait ("Level (optional)").
              const traitSelect = (d: (typeof selects)[number], extra: string) => (
                <select
                  key={d.key}
                  aria-label={d.label}
                  className={`${plain} h-8 min-w-0 px-1 ${extra} ${r.traits[d.key] ? "" : "text-slate-400"}`}
                  value={r.traits[d.key] ?? ""}
                  onChange={(e) => setRow(i, { traits: { ...r.traits, [d.key]: e.target.value } })}
                >
                  <option value="">{traitsBelow ? `${d.label} (optional)` : "(optional)"}</option>
                  {(d.options ?? []).map((o) => (
                    <option key={o} value={o} className="text-slate-800">
                      {o}
                    </option>
                  ))}
                </select>
              );
              const rowErrors = ["count", "codeStart", "prefix", "start", "traits"]
                .map((k) => fe.errors[`${k}-${i}`])
                .filter((m): m is string => !!m);
              return (
                <div
                  key={i}
                  role="group"
                  aria-label={`Row ${i + 1}`}
                  className="grid items-center gap-x-1.5 gap-y-1"
                  style={{ gridTemplateColumns: "subgrid", gridColumn: "1 / -1" }}
                >
                  <input
                    aria-label="How many"
                    type="number"
                    min={1}
                    max={MAX_UNITS}
                    autoFocus={i === 0}
                    className={box(`count-${i}`)}
                    value={r.count}
                    onChange={(e) => { fe.clearField(`count-${i}`); setRow(i, { count: e.target.value }); }}
                  />
                  <input
                    aria-label="Codes from"
                    inputMode="numeric"
                    placeholder="none"
                    className={box(`codeStart-${i}`)}
                    value={r.codeStart}
                    onChange={(e) => { fe.clearField(`codeStart-${i}`); setRow(i, { codeStart: e.target.value, codeEdited: true }); }}
                  />
                  {names && (
                    <>
                      <input
                        aria-label="Name prefix"
                        className={box(`prefix-${i}`)}
                        value={r.prefix}
                        onChange={(e) => { fe.clearField(`prefix-${i}`); setRow(i, { prefix: e.target.value }); }}
                      />
                      <input
                        aria-label="Start number"
                        type="number"
                        min={0}
                        className={box(`start-${i}`)}
                        value={r.start}
                        onChange={(e) => { fe.clearField(`start-${i}`); setRow(i, { start: e.target.value }); }}
                      />
                    </>
                  )}
                  {!traitsBelow && selects.map((d) => traitSelect(d, ""))}
                  {inlinePreview && (
                    <span className="truncate text-xs text-slate-500" title={codes}>
                      {codes !== "" ? `→ ${codes}` : ""}
                    </span>
                  )}
                  {rows.length > 1 ? (
                    <button
                      type="button"
                      className="h-8 w-5 rounded-sm text-slate-400 hover:bg-red-50 hover:text-red-600"
                      aria-label={`Remove row ${i + 1}`}
                      title={`Remove row ${i + 1}`}
                      onClick={() => { fe.clearAll(); setRows((cur) => chainCodes(cur.filter((_, j) => j !== i))); }}
                    >
                      ✕
                    </button>
                  ) : (
                    <span aria-hidden="true" />
                  )}
                  {traitsBelow && (
                    <div className="flex gap-1.5" style={{ gridColumn: "1 / -1" }}>
                      {selects.map((d) => traitSelect(d, "flex-1"))}
                    </div>
                  )}
                  {line !== "" && (
                    <p className="text-xs text-slate-500" style={{ gridColumn: "1 / -1" }}>
                      {line}
                    </p>
                  )}
                  {rowErrors.length > 0 && (
                    <div style={{ gridColumn: "1 / -1" }}>
                      {rowErrors.map((m) => (
                        <FieldError key={m} msg={m} />
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <button type="button" className="text-sm underline text-slate-700" onClick={addRow}>
            + Add a row
          </button>
          <button
            type="button"
            aria-expanded={names}
            className="text-sm text-slate-600 hover:text-slate-900"
            onClick={() => { fe.clearAll(); setNames(!names); }}
          >
            {names ? "▾" : "▸"} Give them names too (optional)
          </button>
        </div>
        {!names && <p className="text-xs text-slate-500">Each place is named by its code.</p>}
        <CapacityField id="inv-each-capacity" value={eachCapacity} onChange={(v) => { fe.clearField("capacity"); setEachCapacity(v); }} error={fe.errors.capacity} label="Each place holds" plural />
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
          {busy ? "Saving…" : submitLabel}
        </Button>
        <Button type="button" size="sm" variant="secondary" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
