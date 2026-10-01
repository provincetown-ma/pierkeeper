import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { AvailableInventory } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { useBrand } from "../auth/ui";
import { useFlash } from "../flash/FlashProvider";
import { api } from "../auth/csrf";
import { apiCall } from "../lib/apiCall";
import { useMapData } from "../map/useMapData";
import { PageShell } from "../ui/PageShell";
import { InventoryBrowser } from "../inventory/InventoryBrowser";
import { unitOpen } from "../inventory/tree";

// Available is the public "What's available" page: for each permit type that sells places
// (kayak-rack slots, dinghy-dock spaces, …), the places and how many are open. An open place
// links to the apply form with that place chosen. Each tree links to its own public page
// (/inventory/kayak-racks). The page never shows who holds a place.
export default function Available() {
  usePageTitle("What's available");
  const brand = useBrand();
  const flash = useFlash();
  const { data: mapData } = useMapData();
  const [list, setList] = useState<AvailableInventory[] | null>(null);
  const [typeId, setTypeId] = useState<string | null>(null);

  useEffect(() => {
    void apiCall(() => api.GET("/inventory/available", {}), {
      flash,
      onSuccess: (d) => {
        setList(d ?? []);
        setTypeId(d?.[0]?.permitTypeId ?? null);
      },
      onError: () => {
        setList([]);
        return false;
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const chosen = list?.find((t) => t.permitTypeId === typeId) ?? null;
  // The trees of the chosen type: its root nodes that have a slug.
  const trees = chosen ? chosen.nodes.filter((n) => n.parentId == null && n.slug) : [];

  return (
    <PageShell
      title="What's available"
      subtitle="See which places are open now. Choose an open place to apply for it."
      maxWidth="max-w-3xl"
    >
      {list === null ? (
        <p className="text-sm text-slate-400">Loading…</p>
      ) : list.length === 0 ? (
        <p className="text-sm text-slate-500">Nothing to show yet.</p>
      ) : (
        <div className="space-y-4">
          <div role="radiogroup" aria-label="Permit type" className="flex flex-wrap gap-2">
            {list.map((t) => {
              const on = t.permitTypeId === typeId;
              return (
                <button
                  key={t.permitTypeId}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setTypeId(t.permitTypeId)}
                  className={`rounded-full border px-3 py-1 text-sm font-medium ${on ? "text-white" : "bg-white text-slate-700 hover:bg-slate-50"}`}
                  style={on ? { background: brand, borderColor: brand } : undefined}
                >
                  {t.permitTypeName}
                </button>
              );
            })}
          </div>
          {trees.length > 0 && (
            <nav aria-label="Places pages" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              <span className="text-slate-500">Each place has its own page:</span>
              {trees.map((r) => (
                <Link key={r.id} to={`/inventory/${r.slug}`} className="font-medium hover:underline" style={{ color: brand }}>
                  {r.name}
                </Link>
              ))}
            </nav>
          )}
          {chosen && (
            <InventoryBrowser
              nodes={chosen.nodes}
              traitDefs={chosen.traitDefs}
              mode="public"
              mapData={mapData}
              brand={brand}
              unitAction={(u) =>
                unitOpen(u) ? (
                  <Link to={`/apply/${chosen.slug}?unit=${u.id}`} className="text-sm font-medium hover:underline" style={{ color: brand }}>
                    Apply for this
                  </Link>
                ) : null
              }
            />
          )}
        </div>
      )}
    </PageShell>
  );
}
