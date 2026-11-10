import { useCallback, useEffect, useState } from "react";
import type { InventoryNode, InventoryRoot, InventoryTree } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverMessage } from "../lib/apiCall";
import { Button } from "../ui/Button";
import { InventoryTreeEditor } from "./InventoryTreeEditor";
import { roomText } from "./tree";

// PermitLocations is the Locations tab of a permit: the locations the permit sells, each with
// its full editor (spots, quantities, map points), so the admin sets up a permit and what it
// sells on one page (issue #276). A permit for an action, such as driving on the beach, has
// no locations and needs none. The first "Add locations" makes a top-level location named
// after the permit and links it; "Use locations that exist" links one that another permit
// may sell too (a resident and a non-resident permit for one parking lot).
export function PermitLocations({
  permit,
  brand,
  onChanged,
}: {
  permit: { id: string; name: string; spatialMode: string };
  brand: string;
  // The permit changed on the server (it started or stopped selling locations).
  onChanged: () => void;
}) {
  const flash = useFlash();
  const [trees, setTrees] = useState<InventoryTree[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [existing, setExisting] = useState("");
  const [stopping, setStopping] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data: roots, response } = await api.GET("/admin/inventory");
    if (!response.ok || !roots) return setFailed(true);
    const loaded = await Promise.all(
      (roots as InventoryRoot[]).map((r) => api.GET("/admin/inventory/{rootId}", { params: { path: { rootId: r.id } } }).then(({ data }) => data)),
    );
    if (loaded.some((t) => !t)) return setFailed(true);
    setFailed(false);
    setTrees(loaded as InventoryTree[]);
  }, []);
  useEffect(() => {
    void load();
  }, [load, permit.id]);

  if (permit.spatialMode === "mooring") {
    return <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-600">The mooring permit sells moorings. Place them on the harbor map.</p>;
  }
  if (failed) return <p className="text-sm text-red-600">Couldn't load the locations. Reload the page to try again.</p>;
  if (!trees) return <p className="text-sm text-slate-400">Loading…</p>;

  const linksIn = (t: InventoryTree) => t.linkedTypes.filter((l) => l.permitTypeId === permit.id);
  const mine = trees.filter((t) => linksIn(t).length > 0);
  const others = trees.filter((t) => linksIn(t).length === 0 && t.root.active);
  const hasArea = permit.spatialMode === "area";

  const link = (nodeId: string, success: string) =>
    apiCall(() => api.POST("/admin/inventory/nodes/{id}/permit-types", { params: { path: { id: nodeId } }, body: { permitTypeId: permit.id } }), {
      flash,
      success,
      onSuccess: () => {
        setExisting("");
        void load();
        onChanged();
      },
      onError: (_status, err) => {
        flash.error(serverMessage(err) ?? "Couldn't add the location.");
        return true;
      },
    });

  // addFirst makes the permit's own top-level location, named after the permit, and links it.
  async function addFirst() {
    setBusy(true);
    const { data, response } = await api.POST("/admin/inventory", { body: { name: permit.name } });
    if (!response.ok || !data) flash.error("Couldn't add the location.");
    else await link(data.id, "Locations added. Add each location below.");
    setBusy(false);
  }

  async function stop(t: InventoryTree) {
    setBusy(true);
    let ok = true;
    for (const l of linksIn(t)) {
      const { response } = await api.DELETE("/admin/inventory/nodes/{id}/permit-types/{permitTypeId}", {
        params: { path: { id: l.nodeId, permitTypeId: permit.id } },
      });
      ok = ok && response.ok;
    }
    if (ok) flash.success(`${permit.name} no longer sells ${t.root.name}.`);
    else flash.error("Couldn't stop selling the location.");
    setStopping(null);
    setBusy(false);
    void load();
    onChanged();
  }

  const nameOf = (t: InventoryTree, id: string) => t.nodes.find((n) => n.id === id)?.name ?? "";
  return (
    <div className="space-y-5">
      {mine.length === 0 && (
        <div className="rounded-xl border bg-white p-5 text-sm text-slate-600 space-y-2">
          <p className="font-medium text-slate-800">This permit has no locations.</p>
          <p>
            A permit for an action, such as driving on the beach, needs none. Add locations when the permit is for a spot (a kayak rack, a slip) or for the use of
            an area (boat storage on a beach).
          </p>
          {hasArea && <p className="text-amber-700">This permit has a drawn area. Choose "Anywhere in town" in Settings before you add locations.</p>}
        </div>
      )}

      {mine.map((t) => {
        const links = linksIn(t);
        const whole = links.some((l) => l.nodeId === t.root.id);
        return (
          <section key={t.root.id} aria-label={t.root.name} className="space-y-3">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h3 className="font-semibold text-slate-800">{t.root.name}</h3>
              <span className="text-sm text-slate-500">{roomText(t.root)}</span>
              {!whole && <span className="text-xs text-slate-500">This permit sells only: {links.map((l) => nameOf(t, l.nodeId)).join(", ")}</span>}
              <span className="ml-auto">
                {stopping === t.root.id ? (
                  <span className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
                    The permits sold here stand.
                    <Button type="button" size="sm" disabled={busy} onClick={() => void stop(t)}>
                      Stop selling
                    </Button>
                    <Button type="button" size="sm" variant="secondary" onClick={() => setStopping(null)}>
                      Keep
                    </Button>
                  </span>
                ) : (
                  <button type="button" className="text-sm text-slate-500 underline hover:text-slate-800" onClick={() => setStopping(t.root.id)}>
                    Stop selling {t.root.name}
                  </button>
                )}
              </span>
            </div>
            <InventoryTreeEditor
              tree={t}
              selectedId={selected[t.root.id] ?? null}
              brand={brand}
              onSelect={(id) => setSelected((s) => ({ ...s, [t.root.id]: id }))}
              onReload={(selectId) => {
                if (selectId) setSelected((s) => ({ ...s, [t.root.id]: selectId }));
                void load();
              }}
              onDeleted={(node: InventoryNode) => {
                if (node.parentId) setSelected((s) => ({ ...s, [t.root.id]: node.parentId as string }));
                void load();
                if (!node.parentId) onChanged();
              }}
            />
          </section>
        );
      })}

      {!hasArea && (
        <div className="flex flex-wrap items-end gap-3 border-t pt-4 text-sm">
          {mine.length === 0 && (
            <Button type="button" disabled={busy} onClick={() => void addFirst()}>
              Add locations
            </Button>
          )}
          {others.length > 0 && (
            <div className="flex items-end gap-2">
              <label className="block">
                <span className="block text-slate-600 mb-1">Use locations that exist</span>
                <select className="h-9 rounded-lg border border-slate-300 px-2" value={existing} onChange={(e) => setExisting(e.target.value)}>
                  <option value="">Choose…</option>
                  {others.map((t) => (
                    <option key={t.root.id} value={t.root.id}>
                      {t.root.name}
                    </option>
                  ))}
                </select>
              </label>
              <Button type="button" variant="secondary" disabled={busy || existing === ""} onClick={() => void link(existing, "Location added to the permit.")}>
                Add
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
