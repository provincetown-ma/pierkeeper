import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { InventoryNode, InventoryTraitDef } from "@harbor/core";
import type { MapData } from "../map/useMapData";
import { HarborMap, type Place } from "../map/HarborMap";
import { BrowserList } from "./BrowserList";
import { InventoryPhotoStrip } from "./InventoryPhotoStrip";
import { childrenOf, countsUnder, filterableTraits, pathTo, unitMatches, unitOpen, type TraitFilter } from "./tree";

// The level the browser opens on: the level the caller asks for, else the parent of a chosen
// unit, else inside the one top node, else the top level (null).
function startLevel(nodes: InventoryNode[], selectedUnitId?: string, initialLevelId?: string): string | null {
  if (initialLevelId && nodes.some((n) => n.id === initialLevelId && n.kind === "group")) return initialLevelId;
  const sel = selectedUnitId ? nodes.find((n) => n.id === selectedUnitId) : undefined;
  if (sel?.parentId && nodes.some((n) => n.id === sel.parentId)) return sel.parentId;
  const top = childrenOf(nodes, null);
  return top.length === 1 && top[0].kind === "group" ? top[0].id : null;
}

// toFilter turns the filter row's text values into typed trait values. "" = Any.
function toFilter(raw: Record<string, string>, defs: InventoryTraitDef[]): TraitFilter {
  const f: TraitFilter = {};
  for (const d of defs) {
    const v = raw[d.key];
    if (!v) continue;
    if (d.fieldType === "boolean") f[d.key] = v === "yes";
    else if (d.fieldType === "number") f[d.key] = Number(v);
    else f[d.key] = v;
  }
  return f;
}

// toPlace makes a map place of a node that has a marker point. A group's marker shows
// "open/total"; a group with nothing open is gray but can still be clicked to look inside.
function toPlace(n: InventoryNode, c: { open: number; total: number }): Place | null {
  const mp = n.markerPoint;
  if (!mp || mp.length < 2) return null;
  const g = n.geom as { type?: string } | null | undefined;
  const polygon = g?.type === "Polygon" || g?.type === "MultiPolygon" ? (g as GeoJSON.Polygon | GeoJSON.MultiPolygon) : undefined;
  const group = n.kind === "group";
  return {
    id: n.id,
    label: n.name,
    lng: mp[0],
    lat: mp[1],
    available: group ? c.open > 0 : unitOpen(n),
    selectable: group ? true : unitOpen(n),
    count: group ? `${c.open}/${c.total}` : undefined,
    polygon,
  };
}

// InventoryBrowser is the ONE way to browse an inventory tree: on the What's available page,
// in the apply form and on the harbormaster's issue page. A breadcrumb walks the levels, a
// filter row narrows the counts and the units by trait, and a list plus a map show the
// children of the level being browsed. Admin mode also names the holder of a taken unit.
export function InventoryBrowser({
  nodes,
  traitDefs,
  mode,
  mapData,
  brand,
  selectedUnitId,
  onSelectUnit,
  unitAction,
  initialLevelId,
}: {
  nodes: InventoryNode[];
  traitDefs: InventoryTraitDef[];
  mode: "public" | "apply" | "admin";
  mapData?: MapData | null;
  brand: string;
  selectedUnitId?: string;
  onSelectUnit?: (id: string) => void;
  unitAction?: (unit: InventoryNode) => ReactNode;
  initialLevelId?: string; // a group to open on (a click on the harbor map)
}) {
  const [level, setLevel] = useState<string | null>(() => startLevel(nodes, selectedUnitId, initialLevelId));
  const [raw, setRaw] = useState<Record<string, string>>({});
  // A new tree (another permit type) starts over.
  useEffect(() => {
    setLevel(startLevel(nodes, selectedUnitId, initialLevelId));
    setRaw({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes]);

  const top = useMemo(() => childrenOf(nodes, null), [nodes]);
  const current = level ? nodes.find((n) => n.id === level) : undefined;
  // The filter row: the defs of the root being browsed, or at the top level only the keys
  // every root defines with the same type.
  const defs = useMemo(
    () => filterableTraits(traitDefs, current ? [current.rootId] : top.map((n) => n.rootId)),
    [traitDefs, current, top],
  );
  const filter = useMemo(() => toFilter(raw, defs), [raw, defs]);
  const counts = useMemo(() => countsUnder(nodes, filter), [nodes, filter]);
  const items = useMemo(
    () =>
      childrenOf(nodes, level).filter(
        (n) => (n.kind === "group" || unitMatches(n, filter)) && (mode === "admin" || n.active),
      ),
    [nodes, level, filter, mode],
  );
  const places = useMemo(
    () => items.map((n) => toPlace(n, counts.get(n.id) ?? { open: 0, total: 0 })).filter((p): p is Place => p !== null),
    [items, counts],
  );
  const crumbs = level ? pathTo(nodes, level) : [];
  const center = current?.markerPoint && current.markerPoint.length >= 2 ? { lng: current.markerPoint[0], lat: current.markerPoint[1] } : null;

  function onMapSelect(id: string) {
    const n = nodes.find((x) => x.id === id);
    if (n?.kind === "group") setLevel(id);
    else if (n) onSelectUnit?.(id);
  }

  return (
    <div className="space-y-3">
      <nav aria-label="Breadcrumb" className="text-sm text-slate-600">
        {top.length > 1 && (
          <>
            {level ? (
              <button type="button" className="hover:underline" style={{ color: brand }} onClick={() => setLevel(null)}>All</button>
            ) : (
              <span>All</span>
            )}
            {crumbs.length > 0 && " › "}
          </>
        )}
        {crumbs.map((n, i) => (
          <span key={n.id}>
            {i > 0 && " › "}
            {i < crumbs.length - 1 ? (
              <button type="button" className="hover:underline" style={{ color: brand }} onClick={() => setLevel(n.id)}>{n.name}</button>
            ) : (
              <span className="font-medium text-slate-800">{n.name}</span>
            )}
          </span>
        ))}
      </nav>

      {current?.photos && current.photos.length > 0 && (
        <InventoryPhotoStrip photos={current.photos} placeName={current.name} />
      )}

      {defs.length > 0 && (
        <div className="flex flex-wrap gap-3">
          {defs.map((d) => (
            <label key={d.key} className="text-sm text-slate-600">
              {d.label}{" "}
              <select
                className="ml-1 rounded-sm border px-2 py-1"
                value={raw[d.key] ?? ""}
                onChange={(e) => setRaw((r) => ({ ...r, [d.key]: e.target.value }))}
              >
                <option value="">Any</option>
                {d.fieldType === "boolean" ? (
                  <>
                    <option value="yes">Yes</option>
                    <option value="no">No</option>
                  </>
                ) : (
                  [...new Set(d.options.length > 0 ? d.options : unitValues(nodes, d))].map((o) => (
                    <option key={o} value={o}>{o}</option>
                  ))
                )}
              </select>
            </label>
          ))}
        </div>
      )}

      <BrowserList
        items={items}
        counts={counts}
        traitDefs={traitDefs}
        mode={mode}
        brand={brand}
        onOpenGroup={setLevel}
        selectedUnitId={selectedUnitId}
        onSelectUnit={onSelectUnit}
        unitAction={unitAction}
      />

      {mapData && places.length > 0 && (
        <HarborMap key={level ?? "top"} size="panel" data={mapData} brand={brand} places={places} selectedId={selectedUnitId} onSelect={onMapSelect} focus={center} />
      )}
    </div>
  );
}

// unitValues lists the values the units carry for a text or number trait, so the filter can
// offer them (such a trait has no fixed options).
function unitValues(nodes: InventoryNode[], d: InventoryTraitDef): string[] {
  const vals = nodes
    .filter((n) => n.kind === "unit" && n.rootId === d.rootId)
    .map((n) => n.traits?.[d.key])
    .filter((v) => v !== undefined && v !== null && v !== "")
    .map(String);
  return [...new Set(vals)].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}
