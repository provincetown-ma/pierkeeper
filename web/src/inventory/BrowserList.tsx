import type { ReactNode } from "react";
import type { InventoryNode, InventoryTraitDef } from "@harbor/core";
import { unitOpen, unitTitle } from "./tree";
import { InventoryPhotoStrip } from "./InventoryPhotoStrip";

// traitText shows one trait value in words: booleans as Yes/No, others as written.
function traitText(v: unknown): string {
  if (v === true) return "Yes";
  if (v === false) return "No";
  return String(v);
}

// BrowserList is the list half of the InventoryBrowser: the children of the level being
// browsed. A group shows its open count and opens its level; a unit shows its traits, whether
// it is open, and (when the caller asks) a radio to choose it and an action.
export function BrowserList({
  items,
  counts,
  traitDefs,
  mode,
  brand,
  onOpenGroup,
  selectedUnitId,
  onSelectUnit,
  unitAction,
}: {
  items: InventoryNode[];
  counts: Map<string, { open: number; total: number }>;
  traitDefs: InventoryTraitDef[];
  mode: "public" | "apply" | "admin";
  brand: string;
  onOpenGroup: (id: string) => void;
  selectedUnitId?: string;
  onSelectUnit?: (id: string) => void;
  unitAction?: (unit: InventoryNode) => ReactNode;
}) {
  if (items.length === 0) return <p className="text-sm text-slate-500">Nothing here matches.</p>;
  return (
    <ul className="divide-y rounded-lg border bg-white">
      {items.map((n) => {
        if (n.kind === "group") {
          const c = counts.get(n.id) ?? { open: 0, total: 0 };
          return (
            <li key={n.id} className="space-y-2 px-4 py-3">
              <button
                type="button"
                onClick={() => onOpenGroup(n.id)}
                className="flex w-full items-center justify-between gap-3 text-left hover:opacity-80"
              >
                <span className="font-medium text-slate-800">
                  {n.name} · {c.open} of {c.total} open
                  {!n.active && <span className="ml-2 text-xs text-slate-400">(retired)</span>}
                </span>
                <span aria-hidden="true" className="text-slate-400">›</span>
              </button>
              {n.photos && n.photos.length > 0 && (
                <InventoryPhotoStrip compact photos={n.photos} placeName={n.name} />
              )}
            </li>
          );
        }
        const open = unitOpen(n);
        const defs = traitDefs.filter((d) => d.rootId === n.rootId);
        const chips = defs
          .filter((d) => n.traits?.[d.key] !== undefined && n.traits?.[d.key] !== null && n.traits?.[d.key] !== "")
          .map((d) => `${d.label}: ${traitText(n.traits[d.key])}`);
        const radioId = `unit-${n.id}`;
        return (
          <li key={n.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
            {onSelectUnit && open && (
              <input
                id={radioId}
                type="radio"
                name="inventory-unit"
                checked={selectedUnitId === n.id}
                onChange={() => onSelectUnit(n.id)}
                style={{ accentColor: brand }}
              />
            )}
            <label htmlFor={onSelectUnit && open ? radioId : undefined} className="font-medium text-slate-800">
              {unitTitle(n)}
            </label>
            {chips.map((t) => (
              <span key={t} className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">{t}</span>
            ))}
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                !n.active ? "bg-slate-100 text-slate-500" : open ? "bg-green-100 text-green-800" : "bg-slate-200 text-slate-600"
              }`}
            >
              {!n.active ? "Retired" : open ? "Open" : "Taken"}
            </span>
            {mode === "admin" && n.holder && <span className="text-xs text-slate-500">Held by {n.holder.name}</span>}
            {unitAction && <span className="ml-auto">{unitAction(n)}</span>}
            {n.photos && n.photos.length > 0 && (
              <div className="w-full pt-1">
                <InventoryPhotoStrip compact photos={n.photos} placeName={unitTitle(n)} />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
