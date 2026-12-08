import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import type { InventoryTree } from "@harbor/core";
import { api } from "../auth/csrf";
import { usePageTitle } from "../usePageTitle";
import { roomText } from "../inventory/tree";
import { PageShell } from "../ui/PageShell";
import { pathLabel, pathTo, unitTitle } from "../inventory/tree";
import { formatDay } from "../lib/format";

// The Manifest directory includes every unit, even in nested or retired groups.
// The existing builder remains the single place for configuration and editing.
export default function AdminInventoryRecords() {
  const { rootId = "" } = useParams();
  const [tree, setTree] = useState<InventoryTree | null>(null);
  usePageTitle(tree?.root.name ?? "Location records");
  const [state, setState] = useState<"loading" | "ok" | "missing" | "error">("loading");
  const [query, setQuery] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setTree(null); setState("loading"); setQuery("");
    void api.GET("/admin/inventory/{rootId}", { params: { path: { rootId } } }).then(({ data, response }) => {
      if (!live) return;
      if (response.ok && data) { setTree(data); setState("ok"); }
      else setState(response.status === 404 ? "missing" : "error");
    }).catch(() => { if (live) setState("error"); });
    return () => { live = false; };
  }, [rootId, attempt]);
  const units = tree?.nodes.filter((node) => node.rootId === tree.root.id && node.kind === "unit") ?? [];
  const visible = units.filter((node) => `${pathLabel(tree!.nodes, node.id)} ${node.name} ${node.holder?.name ?? ""} ${node.holder?.permitNumber ?? ""}`.toLowerCase().includes(query.trim().toLowerCase()));
  return <PageShell title={tree?.root.name ?? "Location records"} maxWidth="max-w-5xl"
    subtitle={tree ? "All spots of this location, including the spots of the locations inside it." : undefined}>
    {state === "loading" && <p className="text-sm text-slate-500">Loading…</p>}
    {state === "missing" && <p>This location is not available in this municipality.</p>}
    {state === "error" && <p role="alert">Could not load the records. <button className="underline" onClick={() => setAttempt((value) => value + 1)}>Try again</button></p>}
    {tree && <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-600">{units.length} {units.length === 1 ? "item" : "items"}{!tree.root.active && " · Retired location"}</p>
        <Link className="text-sm underline" to={`/console/inventory/${tree.root.slug || tree.root.id}`}>Manage this inventory</Link>
      </div>
      <label className="mb-4 block text-sm">Search items
        <input className="mt-1 block w-full rounded-lg border px-3 py-2" type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      {units.length === 0 ? <p>No items in this tree yet.</p> : visible.length === 0 ? <p>No items match your search.</p> :
        <ul className="divide-y rounded-xl border bg-white">
          {visible.map((node) => {
            const retired = pathTo(tree.nodes, node.id).some((ancestor) => !ancestor.active);
            return <li key={node.id} className="flex flex-wrap items-start justify-between gap-3 p-4">
              <div className="min-w-0 break-words">
                <Link className="font-semibold underline" to={`/console/inventory/${tree.root.slug || tree.root.id}?node=${node.id}`}>{unitTitle(node)}</Link>
                <p className="mt-1 text-sm text-slate-500">{pathLabel(tree.nodes, node.id)}</p>
                {node.holder && <p className="mt-1 text-sm">
                  <Link className="underline" to={`/console/permits/${node.holder.permitId}`}>{node.holder.name}{node.holder.permitNumber && ` · ${node.holder.permitNumber}`}</Link>
                  {node.holder.periodEnd && ` · Ends ${formatDay(node.holder.periodEnd)}`}
                </p>}
              </div>
              <span className={`rounded-full px-2 py-1 text-xs ${retired ? "bg-slate-100 text-slate-700" : node.status === "taken" ? "bg-amber-100 text-amber-800" : "bg-green-100 text-green-800"}`}>
                {retired ? "Retired" : node.capacity === 1 && !node.unlimited ? (node.status === "taken" ? "Occupied" : "Open") : roomText(node)}
              </span>
            </li>;
          })}
        </ul>}
    </>}
  </PageShell>;
}
