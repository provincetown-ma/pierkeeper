import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import type { InventoryNode, InventoryTree } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { PageShell } from "../ui/PageShell";
import { Tabs } from "../ui/Tabs";
import { roomText } from "../inventory/tree";
import { InventoryTreeEditor } from "../inventory/InventoryTreeEditor";
import { InventoryTraitsEditor } from "../inventory/InventoryTraitsEditor";

type Tab = "places" | "traits";

// An old link names the tree by its id. The page reads it by id and moves to the slug URL.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// AdminInventoryTree is the builder for one inventory tree. The Places tab has the tree on
// the left (expand, select, and each node's actions) and the selected node on the right. The
// Traits tab edits the tree's trait schema. The selected node and the tab live in the URL.
// The URL names the tree by its slug (/admin/inventory/kayak-racks); an id still works.
export default function AdminInventoryTree() {
  usePageTitle("Locations");
  const brand = useBrand();
  const nav = useNavigate();
  const location = useLocation();
  const { slug: param = "" } = useParams();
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

  // The loaded tree's id and slug. A reload of the same tree reads by id, so it still works
  // after the slug changes.
  const loaded = useRef<{ id: string; slug: string } | null>(null);
  const search = location.search;

  const load = useCallback(async () => {
    const known = loaded.current && loaded.current.slug === param ? loaded.current.id : null;
    const id = UUID_RE.test(param) ? param : known;
    const { data, response } = id
      ? await api.GET("/admin/inventory/{rootId}", { params: { path: { rootId: id } } })
      : await api.GET("/admin/inventory/by-slug/{slug}", { params: { path: { slug: param } } });
    if (!response.ok || !data) {
      setNotFound(true);
      return;
    }
    setNotFound(false);
    loaded.current = { id: data.root.id, slug: data.root.slug };
    setTree(data);
    if (data.root.slug && data.root.slug !== param) {
      nav({ pathname: `/console/inventory/${data.root.slug}`, search }, { replace: true });
    }
  }, [param, nav, search]);

  useEffect(() => {
    // The page moved itself to the slug URL of the tree it has: no need to read it again.
    if (loaded.current && loaded.current.slug === param) return;
    void load();
    // Only a new tree in the URL reads again; a ?node= or ?tab= change does not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [param]);

  const reload = useCallback(
    (selectId?: string) => {
      if (selectId) setParam("node", selectId);
      void load();
    },
    [load, setParam],
  );

  function onDeleted(node: InventoryNode) {
    if (node.id === tree?.root.id) {
      nav("/console/inventory");
      return;
    }
    setParam("node", node.parentId ?? null);
    void load();
  }

  if (notFound) {
    return (
      <PageShell title="Locations" backLink={{ to: "/console/inventory", label: "Locations" }}>
        <p className="text-sm text-slate-500">
          We could not find this location. <Link to="/console/inventory" className="underline">See all locations</Link>.
        </p>
      </PageShell>
    );
  }
  if (!tree) {
    return (
      <PageShell title="Locations" backLink={{ to: "/console/inventory", label: "Locations" }}>
        <p className="text-sm text-slate-400">Loading…</p>
      </PageShell>
    );
  }

  return (
    <PageShell title={tree.root.name} backLink={{ to: "/console/inventory", label: "Locations" }} maxWidth="max-w-6xl">
      <p className="mb-4 text-sm text-slate-500">{roomText(tree.root)}</p>
      <Tabs
        label="Location sections"
        brand={brand}
        value={tab}
        onChange={(k) => setParam("tab", k === "places" ? null : k)}
        tabs={[
          { key: "places", label: "Spots" },
          { key: "traits", label: "Traits", count: tree.traitDefs.length },
        ]}
      />
      <div className="mt-4">
        {tab === "places" ? (
          <InventoryTreeEditor
            tree={tree}
            selectedId={selectedParam}
            brand={brand}
            onSelect={(id) => setParam("node", id)}
            onReload={reload}
            onDeleted={onDeleted}
          />
        ) : (
          <InventoryTraitsEditor tree={tree} brand={brand} onSaved={setTree} />
        )}
      </div>
    </PageShell>
  );
}
