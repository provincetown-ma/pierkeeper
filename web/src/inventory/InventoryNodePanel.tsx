import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import type { InventoryNode, InventoryTree } from "@harbor/core";
import { appBase } from "../lib/appBase";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { serverField, serverMessage } from "../lib/apiCall";
import { formatDay } from "../lib/format";
import { useFormErrors, fieldBorder, FieldError } from "../lib/formErrors";
import { useAutosave } from "../lib/useAutosave";
import { DynamicField } from "../ui/DynamicField";
import { SaveStatus } from "../ui/SaveStatus";
import { capacityBody, capacityOf, retiredByAncestor, sameCapacity, traitField, traitsForSave, type CapacityValue } from "./admin";
import { CapacityField } from "./CapacityField";
import { gpsText, pathTo, roomText, unitTitle } from "./tree";
import { InventoryShapeEditor } from "./InventoryShapeEditor";
import { InventorySoldBy } from "./InventorySoldBy";
import { InventoryPhotoManager } from "./InventoryPhotoManager";

type NodeDraft = {
  name: string;
  code: string;
  slug: string;
  capacity: CapacityValue;
  values: Record<string, unknown>;
};

// InventoryNodePanel is the right half of the inventory builder: the selected node's name,
// its traits (units only), its map shape, who holds it, and which permit types sell it.
// Name and traits autosave in place; the shape saves on its own. A root also has
// its Link (the URL slug) and the address of its public page.
export function InventoryNodePanel({
  node,
  tree,
  brand,
  onSelect,
  onChanged,
  placeToken,
}: {
  node: InventoryNode;
  tree: InventoryTree;
  brand: string;
  // Each new value starts the placing of a point on the map (the "GPS missing" flag).
  placeToken?: number;
  onSelect: (id: string) => void;
  onChanged: () => void;
}) {
  const flash = useFlash();
  const fe = useFormErrors();
  const defs = useMemo(() => [...tree.traitDefs].sort((a, b) => a.position - b.position), [tree.traitDefs]);
  const isUnit = node.kind === "unit";
  const isRoot = node.id === tree.root.id;

  // The last accepted values; dirty fields are compared against them before sending PATCH.
  const savedTraits = JSON.stringify(traitsForSave(defs, node.traits ?? {}, node.traits ?? {}));
  const nodeCode = node.code ?? "";
  const nodeSlug = node.slug ?? "";
  const nodeCapacity = capacityOf(node);
  const capacityKey = JSON.stringify(nodeCapacity);
  const initialSaved = { name: node.name, code: nodeCode, slug: nodeSlug, traits: savedTraits, capacity: nodeCapacity };
  const [saved, setSaved] = useState(initialSaved);
  const savedRef = useRef(initialSaved);
  const [capacity, setCapacity] = useState<CapacityValue>(nodeCapacity);
  const [name, setName] = useState(node.name);
  const [code, setCode] = useState(nodeCode);
  const [slug, setSlug] = useState(nodeSlug);
  const [values, setValues] = useState<Record<string, unknown>>(node.traits ?? {});
  const draftRef = useRef<NodeDraft>({
    name: node.name,
    code: nodeCode,
    slug: nodeSlug,
    capacity: nodeCapacity,
    values: node.traits ?? {},
  });
  const baseTraitsRef = useRef<Record<string, unknown>>(node.traits ?? {});
  baseTraitsRef.current = node.traits ?? {};

  const { clearAll, setFieldError } = fe;

  const validateNode = useCallback((): boolean => {
    const d = draftRef.current;
    const s = savedRef.current;
    let valid = true;
    if (!d.name.trim()) {
      setFieldError("name", "Give it a name.");
      valid = false;
    }
    if (isRoot && d.slug.trim().toLowerCase() !== s.slug && !d.slug.trim()) {
      setFieldError("slug", "Give it a link, for example kayak-racks.");
      valid = false;
    }
    if (isUnit && !sameCapacity(d.capacity, s.capacity)) {
      const cap = capacityBody(d.capacity);
      if (cap.error) {
        setFieldError("capacity", cap.error);
        valid = false;
      }
    }
    return valid;
  }, [isRoot, isUnit, setFieldError]);

  const saveNode = useCallback(async () => {
    const d = draftRef.current;
    const s = savedRef.current;
    const traits = traitsForSave(defs, d.values, baseTraitsRef.current);
    const nameDirty = d.name.trim() !== s.name;
    const traitsDirty = isUnit && JSON.stringify(traits) !== s.traits;
    const codeDirty = isUnit && d.code.trim() !== s.code;
    const slugDirty = isRoot && d.slug.trim().toLowerCase() !== s.slug;
    const capacityDirty = isUnit && !sameCapacity(d.capacity, s.capacity);

    if (!nameDirty && !traitsDirty && !codeDirty && !slugDirty && !capacityDirty) {
      return { ok: true };
    }

    const body: { name?: string; code?: string; slug?: string; traits?: Record<string, unknown>; capacity?: number; unlimited?: boolean } = {};
    if (capacityDirty) {
      const cap = capacityBody(d.capacity);
      body.capacity = cap.capacity;
      body.unlimited = cap.unlimited;
    }
    if (nameDirty) body.name = d.name.trim();
    // An empty code removes the code.
    if (codeDirty) body.code = d.code.trim();
    if (slugDirty) body.slug = d.slug.trim().toLowerCase();
    if (traitsDirty) body.traits = traits;

    const res = await api.PATCH("/admin/inventory/nodes/{id}", { params: { path: { id: node.id } }, body });
    if (!res.response.ok) {
      const f = serverField(res.error);
      const msg = serverMessage(res.error) ?? "Could not save changes.";
      if (f === "name" || f === "traits" || f === "code" || f === "slug" || f === "capacity") {
        setFieldError(f, msg);
        return { ok: false, error: "Could not save changes." };
      }
      return { ok: false, error: msg };
    }

    const nextSaved = {
      name: d.name.trim(),
      code: isUnit ? d.code.trim() : s.code,
      slug: isRoot ? d.slug.trim().toLowerCase() : s.slug,
      traits: isUnit ? JSON.stringify(traits) : s.traits,
      capacity: isUnit ? d.capacity : s.capacity,
    };
    savedRef.current = nextSaved;
    setSaved(nextSaved);
    onChanged();
    return { ok: true };
  }, [defs, isRoot, isUnit, node.id, onChanged, setFieldError]);

  const autosave = useAutosave({
    save: saveNode,
    validate: validateNode,
  });
  const { reset: resetAutosave } = autosave;

  // A different node resets the form and autosave state. Server refreshes on the same node
  // only sync fields when nothing local differs, so Saved ✓ stays visible.
  const seedKey = JSON.stringify([node.id, node.name, nodeCode, nodeSlug, savedTraits, capacityKey]);
  const seeded = useRef(seedKey);
  const prevNodeId = useRef(node.id);
  useEffect(() => {
    const nodeChanged = prevNodeId.current !== node.id;
    if (seeded.current === seedKey && !nodeChanged) return;
    seeded.current = seedKey;
    const nextSaved = { name: node.name, code: nodeCode, slug: nodeSlug, traits: savedTraits, capacity: nodeCapacity };
    const nextDraft: NodeDraft = {
      name: node.name,
      code: nodeCode,
      slug: nodeSlug,
      capacity: nodeCapacity,
      values: node.traits ?? {},
    };
    if (nodeChanged) {
      prevNodeId.current = node.id;
      resetAutosave();
      savedRef.current = nextSaved;
      draftRef.current = nextDraft;
      setSaved(nextSaved);
      setCapacity(nodeCapacity);
      setName(node.name);
      setCode(nodeCode);
      setSlug(nodeSlug);
      setValues(node.traits ?? {});
      clearAll();
      return;
    }
    const cur = draftRef.current;
    const prevSaved = savedRef.current;
    const hasLocalChanges =
      cur.name.trim() !== prevSaved.name ||
      (isUnit && cur.code.trim() !== prevSaved.code) ||
      (isRoot && cur.slug.trim().toLowerCase() !== prevSaved.slug) ||
      (isUnit && !sameCapacity(cur.capacity, prevSaved.capacity)) ||
      (isUnit && JSON.stringify(traitsForSave(defs, cur.values, baseTraitsRef.current)) !== prevSaved.traits);
    savedRef.current = nextSaved;
    setSaved(nextSaved);
    if (!hasLocalChanges) {
      draftRef.current = nextDraft;
      setCapacity(nodeCapacity);
      setName(node.name);
      setCode(nodeCode);
      setSlug(nodeSlug);
      setValues(node.traits ?? {});
    }
    // savedTraits and capacityKey stand for node.traits and nodeCapacity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seedKey, node.id, resetAutosave, clearAll]);

  const path = pathTo(tree.nodes, node.id);
  const retired = !node.active || retiredByAncestor(tree.nodes, node.id);
  const holder = node.holder;

  return (
    <div className="rounded-xl border bg-white p-4 space-y-4">
      <h2 className="text-lg font-semibold text-slate-800">{unitTitle(node)}</h2>
      <nav aria-label="Breadcrumb" className="text-sm text-slate-500">
        {path.map((p, i) => (
          <span key={p.id}>
            {i > 0 && <span className="mx-1 text-slate-300">/</span>}
            {p.id === node.id ? (
              <span className="text-slate-800">{unitTitle(p)}</span>
            ) : (
              <button type="button" className="hover:underline" onClick={() => onSelect(p.id)}>
                {unitTitle(p)}
              </button>
            )}
          </span>
        ))}
      </nav>

      <div className="flex flex-wrap gap-2 text-xs">
        <span className="rounded-sm bg-slate-100 px-1.5 py-0.5 text-slate-600">
          {!isUnit ? "Location" : node.unlimited || node.capacity > 1 ? "Shared location" : "Spot"}
        </span>
        {retired && (
          <span className="rounded-sm bg-slate-100 px-1.5 py-0.5 text-slate-500">
            {node.active ? "Retired with a group above it" : "Retired"}
          </span>
        )}
        <span className="text-slate-500">{roomText(node)}</span>
      </div>

      {holder && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
          Held by <span className="font-medium">{holder.name}</span> ·{" "}
          <Link to={`/console/permits/${holder.permitNumber || holder.permitId}`} className="underline" style={{ color: brand }}>
            {holder.permitNumber ? `Permit ${holder.permitNumber}` : "Permit (number pending)"}
          </Link>
          {holder.periodEnd && <span className="text-slate-600"> · ends {formatDay(holder.periodEnd)}</span>}
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void autosave.flush();
        }}
        aria-label="Details"
        className="space-y-3 text-sm"
      >
        <label className="block">
          <span className="block text-slate-600 mb-1">Name</span>
          <input
            id="inv-node-name"
            className={`w-full rounded-sm border px-2 py-1 ${fieldBorder(fe.errors.name)}`}
            value={name}
            onChange={(e) => {
              const val = e.target.value;
              draftRef.current = { ...draftRef.current, name: val };
              setName(val);
              if (!val.trim()) {
                fe.setFieldError("name", "Give it a name.");
                return;
              }
              fe.clearField("name");
              autosave.schedule();
            }}
            onBlur={() => void autosave.flush()}
          />
          <FieldError msg={fe.errors.name} />
        </label>
        {isRoot && (
          <div>
            <label className="block">
              <span className="block text-slate-600 mb-1">Link</span>
              <input
                id="inv-node-slug"
                className={`w-full rounded-sm border px-2 py-1 ${fieldBorder(fe.errors.slug)}`}
                value={slug}
                placeholder="kayak-racks"
                onChange={(e) => {
                  const val = e.target.value;
                  draftRef.current = { ...draftRef.current, slug: val };
                  setSlug(val);
                  if (val.trim().toLowerCase() !== savedRef.current.slug && !val.trim()) {
                    fe.setFieldError("slug", "Give it a link, for example kayak-racks.");
                    return;
                  }
                  fe.clearField("slug");
                  autosave.schedule();
                }}
                onBlur={() => void autosave.flush()}
              />
            </label>
            <FieldError msg={fe.errors.slug} />
            {saved.slug && <PublicPageLink slug={saved.slug} brand={brand} />}
          </div>
        )}
        {isUnit && (
          <label className="block">
            <span className="block text-slate-600 mb-1">Code</span>
            <input
              id="inv-node-code"
              className={`w-full rounded-sm border px-2 py-1 ${fieldBorder(fe.errors.code)}`}
              value={code}
              placeholder="The town's code, for example 097"
              onChange={(e) => {
                const val = e.target.value;
                draftRef.current = { ...draftRef.current, code: val };
                setCode(val);
                fe.clearField("code");
                autosave.schedule();
              }}
              onBlur={() => void autosave.flush()}
            />
            <FieldError msg={fe.errors.code} />
          </label>
        )}
        {isUnit && (
          <CapacityField
            id="inv-node-capacity"
            value={capacity}
            error={fe.errors.capacity}
            onChange={(v) => {
              const prevMode = draftRef.current.capacity.mode;
              draftRef.current = { ...draftRef.current, capacity: v };
              setCapacity(v);
              const cap = capacityBody(v);
              if (v.mode !== prevMode) {
                if (v.mode === "number" && cap.error) {
                  if (v.count.trim() !== "") fe.setFieldError("capacity", cap.error);
                  else fe.clearField("capacity");
                  return;
                }
                fe.clearField("capacity");
                void autosave.saveNow();
                return;
              }
              if (cap.error) {
                fe.setFieldError("capacity", cap.error);
                return;
              }
              fe.clearField("capacity");
              autosave.schedule();
            }}
            onBlur={() => void autosave.flush()}
          />
        )}
        {isUnit && (
          <fieldset className="space-y-2">
            <legend className="font-medium text-slate-700">Traits</legend>
            {defs.length === 0 ? (
              <p className="text-xs text-slate-500">This location has no traits yet. Add them on the Traits tab.</p>
            ) : (
              defs.map((d) => {
                const discrete = d.fieldType === "select" || d.fieldType === "boolean";
                return (
                  <DynamicField
                    key={d.key}
                    idPrefix="inv-trait"
                    field={traitField(d)}
                    value={values[d.key] ?? (d.fieldType === "boolean" ? false : "")}
                    onChange={(v) => {
                      fe.clearField("traits");
                      const nextValues = { ...draftRef.current.values, [d.key]: v };
                      draftRef.current = { ...draftRef.current, values: nextValues };
                      setValues(nextValues);
                      if (discrete) void autosave.saveNow();
                      else autosave.schedule();
                    }}
                    onBlur={discrete ? undefined : () => void autosave.flush()}
                  />
                );
              })
            )}
            <FieldError msg={fe.errors.traits} />
          </fieldset>
        )}
        <SaveStatus status={autosave.status} error={autosave.error} onRetry={() => void autosave.retry()} />
      </form>

      <GpsLine node={node} nodes={tree.nodes} />

      <InventoryShapeEditor node={node} brand={brand} onChanged={onChanged} placeToken={placeToken} />

      <InventoryPhotoManager node={node} brand={brand} onChanged={onChanged} />

      <InventorySoldBy node={node} tree={tree} brand={brand} onChanged={onChanged} />
    </div>
  );
}

// GpsLine shows the node's effective GPS near the map: its own point, an inherited one, or
// "No location yet". Coordinates read latitude, then longitude.
function GpsLine({ node, nodes }: { node: InventoryNode; nodes: InventoryNode[] }) {
  const { text, note } = gpsText(node, nodes);
  const missing = text === "No map point yet";
  return (
    <p className="text-sm">
      <span className="text-slate-500">Map point: </span>
      <span className={missing ? "text-amber-700" : "font-medium text-slate-800"}>{text}</span>
      {note && <span className="text-slate-500"> ({note})</span>}
    </p>
  );
}

// PublicPageLink shows where the public finds this tree, with a button that copies the address.
function PublicPageLink({ slug, brand }: { slug: string; brand: string }) {
  const flash = useFlash();
  const url = `${appBase()}/inventory/${slug}`;
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      flash.success("Address copied.");
    } catch {
      flash.error("Couldn't copy the address. Select it and copy it by hand.");
    }
  }
  return (
    <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
      <span>
        Public page:{" "}
        <a href={url} target="_blank" rel="noreferrer" className="underline" style={{ color: brand }}>
          {url}
        </a>
      </span>
      <button type="button" className="rounded-sm border px-1.5 py-0.5 text-slate-600 hover:bg-slate-50" onClick={() => void copy()}>
        Copy
      </button>
    </p>
  );
}
