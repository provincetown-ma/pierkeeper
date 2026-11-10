import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router";
import type { InventoryNode, InventoryTree } from "@harbor/core";
import { appBase } from "../lib/appBase";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverField, serverMessage } from "../lib/apiCall";
import { formatDay } from "../lib/format";
import { useFormErrors, fieldBorder, FieldError } from "../lib/formErrors";
import { DynamicField } from "../ui/DynamicField";
import { SaveButton } from "../ui/SaveButton";
import { capacityBody, capacityOf, retiredByAncestor, sameCapacity, traitField, traitsForSave, type CapacityValue } from "./admin";
import { CapacityField } from "./CapacityField";
import { gpsText, pathTo, roomText, unitTitle } from "./tree";
import { InventoryShapeEditor } from "./InventoryShapeEditor";

// InventoryNodePanel is the right half of the inventory builder: the selected node's name,
// its traits (units only), its map shape, who holds it, and which permit types sell it.
// Name and traits save in place (convention #18); the shape saves on its own. A root also has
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

  // The last accepted values; the form is dirty when it differs from them.
  const savedTraits = JSON.stringify(traitsForSave(defs, node.traits ?? {}, node.traits ?? {}));
  const nodeCode = node.code ?? "";
  const nodeSlug = node.slug ?? "";
  const nodeCapacity = capacityOf(node);
  const capacityKey = JSON.stringify(nodeCapacity);
  const [saved, setSaved] = useState({ name: node.name, code: nodeCode, slug: nodeSlug, traits: savedTraits, capacity: nodeCapacity });
  const [capacity, setCapacity] = useState<CapacityValue>(nodeCapacity);
  const [name, setName] = useState(node.name);
  const [code, setCode] = useState(nodeCode);
  const [slug, setSlug] = useState(nodeSlug);
  const [values, setValues] = useState<Record<string, unknown>>(node.traits ?? {});
  const [busy, setBusy] = useState(false);

  // A different node, or fresh data from the server, resets the form. Not on mount: the state
  // starts from these values already, and React 19 may run a mount effect after the person
  // has started typing, which put the old value back ("town-beach" + "taken").
  const { clearAll } = fe;
  const seedKey = JSON.stringify([node.id, node.name, nodeCode, nodeSlug, savedTraits, capacityKey]);
  const seeded = useRef(seedKey);
  useEffect(() => {
    if (seeded.current === seedKey) return;
    seeded.current = seedKey;
    setSaved({ name: node.name, code: nodeCode, slug: nodeSlug, traits: savedTraits, capacity: nodeCapacity });
    setCapacity(nodeCapacity);
    setName(node.name);
    setCode(nodeCode);
    setSlug(nodeSlug);
    setValues(node.traits ?? {});
    clearAll();
    // savedTraits stands for node.traits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seedKey]);

  const traits = traitsForSave(defs, values, node.traits ?? {});
  const nameDirty = name.trim() !== saved.name;
  const traitsDirty = isUnit && JSON.stringify(traits) !== saved.traits;
  const codeDirty = isUnit && code.trim() !== saved.code;
  const slugDirty = isRoot && slug.trim().toLowerCase() !== saved.slug;
  const capacityDirty = isUnit && !sameCapacity(capacity, saved.capacity);

  async function save(e: FormEvent) {
    e.preventDefault();
    fe.clearAll();
    if (!name.trim()) {
      fe.setFieldError("name", "Give it a name.");
      return;
    }
    if (slugDirty && !slug.trim()) {
      fe.setFieldError("slug", "Give it a link, for example kayak-racks.");
      return;
    }
    const cap = capacityBody(capacity);
    if (capacityDirty && cap.error) {
      fe.setFieldError("capacity", cap.error);
      return;
    }
    const body: { name?: string; code?: string; slug?: string; traits?: Record<string, unknown>; capacity?: number; unlimited?: boolean } = {};
    if (capacityDirty) {
      body.capacity = cap.capacity;
      body.unlimited = cap.unlimited;
    }
    if (nameDirty) body.name = name.trim();
    // An empty code removes the code.
    if (codeDirty) body.code = code.trim();
    if (slugDirty) body.slug = slug.trim().toLowerCase();
    if (traitsDirty) body.traits = traits;
    setBusy(true);
    await apiCall(() => api.PATCH("/admin/inventory/nodes/{id}", { params: { path: { id: node.id } }, body }), {
      flash,
      success: "Saved.",
      onSuccess: () => {
        setSaved({
          name: name.trim(),
          code: isUnit ? code.trim() : saved.code,
          slug: isRoot ? slug.trim().toLowerCase() : saved.slug,
          traits: JSON.stringify(traits),
          capacity: isUnit ? capacity : saved.capacity,
        });
        onChanged();
      },
      onError: (_status, err) => {
        const f = serverField(err);
        if (f === "name" || f === "traits" || f === "code" || f === "slug" || f === "capacity") {
          fe.setFieldError(f, serverMessage(err) ?? "Check this value.");
          return true;
        }
        return false;
      },
    });
    setBusy(false);
  }

  const path = pathTo(tree.nodes, node.id);
  const pathIds = new Set(path.map((n) => n.id));
  const linked = tree.linkedTypes.filter((l) => pathIds.has(l.nodeId));
  const nameOf = (id: string) => tree.nodes.find((n) => n.id === id)?.name ?? "";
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
          {!isUnit ? "Group" : node.unlimited || node.capacity > 1 ? "Shared place" : "Place"}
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
          <Link to={`/admin/permits/${holder.permitNumber || holder.permitId}`} className="underline" style={{ color: brand }}>
            {holder.permitNumber ? `Permit ${holder.permitNumber}` : "Permit (number pending)"}
          </Link>
          {holder.periodEnd && <span className="text-slate-600"> · ends {formatDay(holder.periodEnd)}</span>}
        </div>
      )}

      <form onSubmit={save} aria-label="Details" className="space-y-3 text-sm">
        <label className="block">
          <span className="block text-slate-600 mb-1">Name</span>
          <input
            id="inv-node-name"
            className={`w-full rounded-sm border px-2 py-1 ${fieldBorder(fe.errors.name)}`}
            value={name}
            onChange={(e) => {
              fe.clearField("name");
              setName(e.target.value);
            }}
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
                  fe.clearField("slug");
                  setSlug(e.target.value);
                }}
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
                fe.clearField("code");
                setCode(e.target.value);
              }}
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
              fe.clearField("capacity");
              setCapacity(v);
            }}
          />
        )}
        {isUnit && (
          <fieldset className="space-y-2">
            <legend className="font-medium text-slate-700">Traits</legend>
            {defs.length === 0 ? (
              <p className="text-xs text-slate-500">This tree has no traits yet. Add them on the Traits tab.</p>
            ) : (
              defs.map((d) => (
                <DynamicField
                  key={d.key}
                  idPrefix="inv-trait"
                  field={traitField(d)}
                  value={values[d.key] ?? (d.fieldType === "boolean" ? false : "")}
                  onChange={(v) => {
                    fe.clearField("traits");
                    setValues((cur) => ({ ...cur, [d.key]: v }));
                  }}
                />
              ))
            )}
            <FieldError msg={fe.errors.traits} />
          </fieldset>
        )}
        <SaveButton dirty={nameDirty || codeDirty || slugDirty || traitsDirty || capacityDirty} busy={busy} size="sm" />
      </form>

      <GpsLine node={node} nodes={tree.nodes} />

      <InventoryShapeEditor node={node} brand={brand} onChanged={onChanged} placeToken={placeToken} />

      <section aria-label="Sold by" className="text-sm">
        <div className="font-medium text-slate-700">Sold by</div>
        {linked.length === 0 ? (
          <p className="text-xs text-slate-500">No permit type sells this yet. Link it in Permit types.</p>
        ) : (
          <ul className="list-disc pl-5 text-slate-600">
            {linked.map((l) => (
              <li key={`${l.permitTypeId}-${l.nodeId}`}>
                {l.permitTypeName}
                {l.nodeId !== node.id && <span className="text-slate-400"> (through {nameOf(l.nodeId)})</span>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

// GpsLine shows the node's effective GPS near the map: its own point, an inherited one, or
// "No location yet". Coordinates read latitude, then longitude.
function GpsLine({ node, nodes }: { node: InventoryNode; nodes: InventoryNode[] }) {
  const { text, note } = gpsText(node, nodes);
  const missing = text === "No location yet";
  return (
    <p className="text-sm">
      <span className="text-slate-500">GPS: </span>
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
