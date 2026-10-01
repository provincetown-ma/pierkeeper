import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import type { InventoryNode, InventoryTree } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { PageShell } from "../ui/PageShell";
import { Tabs } from "../ui/Tabs";
import { InventoryTreeList } from "../inventory/InventoryTreeList";
import { InventoryNodePanel } from "../inventory/InventoryNodePanel";
import { InventoryTraitsEditor } from "../inventory/InventoryTraitsEditor";

type Tab = "places" | "traits";

// AdminInventoryTree is the builder for one inventory tree. The Places tab has the tree on
// the left (expand, select, and each node's actions) and the selected node on the right. The
// Traits tab edits the tree's trait schema. The selected node and the tab live in the URL.
export default function AdminInventoryTree() {
  usePageTitle("Inventory");
  const brand = useBrand();
  const nav = useNavigate();
  const { rootId = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const [tree, setTree] = useState<InventoryTree | null>(null);
  const [notFound, setNotFound] = useState(false);

  const tab: Tab = params.get("tab") === "traits" ? "traits" : "places";
  const selectedParam = params.get("node");

  const setParam = useCallback(
    (key: string, value: string | null) =>
      setParams(
        (p) => {
          const next = new URLSearchParams(p);
          if (value) next.set(key, value);
          else next.delete(key);
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );

  const load = useCallback(async () => {
    const { data, response } = await api.GET("/admin/inventory/{rootId}", { params: { path: { rootId } } });
    if (!response.ok || !data) {
      setNotFound(true);
      return;
    }
    setTree(data);
  }, [rootId]);

  useEffect(() => {
    void load();
  }, [load]);

  const reload = useCallback(
    (selectId?: string) => {
      if (selectId) setParam("node", selectId);
      void load();
    },
    [load, setParam],
  );

  function onDeleted(node: InventoryNode) {
    if (node.id === rootId) {
      nav("/admin/inventory");
      return;
    }
    setParam("node", node.parentId ?? null);
    void load();
  }

  if (notFound) {
    return (
      <PageShell title="Inventory" backLink={{ to: "/admin/inventory", label: "Inventory" }}>
        <p className="text-sm text-slate-500">
          We could not find this inventory. <Link to="/admin/inventory" className="underline">See all inventory</Link>.
        </p>
      </PageShell>
    );
  }
  if (!tree) {
    return (
      <PageShell title="Inventory" backLink={{ to: "/admin/inventory", label: "Inventory" }}>
        <p className="text-sm text-slate-400">Loading…</p>
      </PageShell>
    );
  }

  const selected = tree.nodes.find((n) => n.id === selectedParam) ?? tree.root;

  return (
    <PageShell title={tree.root.name} backLink={{ to: "/admin/inventory", label: "Inventory" }} maxWidth="max-w-6xl">
      <p className="mb-4 text-sm text-slate-500">
        {tree.root.openCount} of {tree.root.totalCount} units open
      </p>
      <Tabs
        label="Inventory sections"
        brand={brand}
        value={tab}
        onChange={(k) => setParam("tab", k === "places" ? null : k)}
        tabs={[
          { key: "places", label: "Places" },
          { key: "traits", label: "Traits", count: tree.traitDefs.length },
        ]}
      />
      <div className="mt-4">
        {tab === "places" ? (
          <div className="grid gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <InventoryTreeList
              nodes={tree.nodes}
              rootId={tree.root.id}
              traitDefs={tree.traitDefs}
              selectedId={selected.id}
              brand={brand}
              onSelect={(id) => setParam("node", id)}
              onChanged={reload}
              onDeleted={onDeleted}
            />
            <InventoryNodePanel node={selected} tree={tree} brand={brand} onSelect={(id) => setParam("node", id)} onChanged={() => void load()} />
          </div>
        ) : (
          <InventoryTraitsEditor tree={tree} brand={brand} onSaved={setTree} />
        )}
      </div>
    </PageShell>
  );
}
