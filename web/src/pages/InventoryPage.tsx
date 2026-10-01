import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { useBrand } from "../auth/ui";
import { api } from "../auth/csrf";
import { useMapData } from "../map/useMapData";
import { PageShell } from "../ui/PageShell";
import { InventoryBrowser } from "../inventory/InventoryBrowser";
import { typesForUnit, unitOpen } from "../inventory/tree";

type PublicInventory = components["schemas"]["PublicInventory"];

// InventoryPage is the public page of one inventory tree (/inventory/kayak-racks): its places,
// how many are open, the harbor map, and "Apply for this" on an open place. It never shows
// who holds a place. When two permit types sell a place, it has one Apply button per type.
export default function InventoryPage() {
  const { slug = "" } = useParams();
  const [inv, setInv] = useState<PublicInventory | null>(null);
  const [state, setState] = useState<"loading" | "ok" | "notFound" | "error">("loading");
  usePageTitle(inv?.root.name ?? "Places");
  const brand = useBrand();
  const { data: mapData } = useMapData();

  useEffect(() => {
    let live = true;
    setState("loading");
    void api.GET("/inventory/by-slug/{slug}", { params: { path: { slug } } }).then(({ data, response }) => {
      if (!live) return;
      if (response.ok && data) {
        setInv(data);
        setState("ok");
      } else {
        setInv(null);
        setState(response.status === 404 ? "notFound" : "error");
      }
    });
    return () => {
      live = false;
    };
  }, [slug]);

  if (state === "notFound" || state === "error") {
    return (
      <PageShell title="Places" maxWidth="max-w-3xl">
        <p className="text-sm text-slate-500">
          {state === "notFound" ? "We could not find these places." : "Couldn't load these places. Please try again."}{" "}
          <Link to="/available" className="underline" style={{ color: brand }}>
            See what's available
          </Link>
          .
        </p>
      </PageShell>
    );
  }
  if (state === "loading" || !inv) {
    return (
      <PageShell title="Places" maxWidth="max-w-3xl">
        <p className="text-sm text-slate-400">Loading…</p>
      </PageShell>
    );
  }

  return (
    <PageShell title={inv.root.name} subtitle="See which places are open now. Choose an open place to apply for it." maxWidth="max-w-3xl">
      <InventoryBrowser
        nodes={inv.nodes}
        traitDefs={inv.traitDefs}
        mode="public"
        mapData={mapData}
        brand={brand}
        unitAction={(u) => {
          if (!unitOpen(u)) return null;
          const types = typesForUnit(inv.nodes, inv.permitTypes, u.id);
          if (types.length === 0) return null;
          return (
            <span className="flex flex-wrap justify-end gap-2">
              {types.map((t) => (
                <Link
                  key={t.id}
                  to={`/apply/${t.slug}?unit=${u.id}`}
                  className="text-sm font-medium hover:underline"
                  style={{ color: brand }}
                >
                  {types.length === 1 ? "Apply for this" : `Apply · ${t.name}`}
                </Link>
              ))}
            </span>
          );
        }}
      />
    </PageShell>
  );
}
