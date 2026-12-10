import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import type { ArchivedInventoryNode, InventoryRoot } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverField, serverMessage } from "../lib/apiCall";
import { formatMoment } from "../lib/format";
import { useFormErrors, fieldBorder, FieldError } from "../lib/formErrors";
import { PageShell } from "../ui/PageShell";
import { Button } from "../ui/Button";
import { RestoreConflictDialog, type RestoreConflict } from "../ui/RestoreConflictDialog";
import { RowLink } from "../ui/RowLink";
import { Tabs } from "../ui/Tabs";
import { slugify } from "../lib/slugify";
import { roomText } from "../inventory/tree";
import { PermitsTabs } from "../inventory/PermitsTabs";

type InventoryRestoreConflict = RestoreConflict & {
  field: "slug" | "code";
};

// AdminInventory lists the municipality's inventory trees (a beach, a dock, a rack area). A
// row opens the tree builder. "New inventory" asks for a name and a link (the URL slug, filled
// from the name until the admin edits it), creates the root, and opens it.
export default function AdminInventory() {
  usePageTitle("Locations");
  const brand = useBrand();
  const flash = useFlash();
  const nav = useNavigate();
  const fe = useFormErrors();

  const [roots, setRoots] = useState<InventoryRoot[] | null>(null);
  const [view, setView] = useState<"active" | "archived">("active");
  const [archived, setArchived] = useState<ArchivedInventoryNode[] | null>(null);
  const [restoreConflict, setRestoreConflict] = useState<InventoryRestoreConflict | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data, response } = await api.GET("/admin/inventory");
    if (!response.ok) {
      setLoadError(true);
      return;
    }
    setRoots(data ?? []);
  }, []);

  const loadArchived = useCallback(async () => {
    const { data, response } = await api.GET("/admin/inventory/archived");
    if (!response.ok) {
      flash.error("Couldn't load archived locations.");
      setArchived([]);
      return;
    }
    setArchived(data ?? []);
  }, [flash]);

  useEffect(() => {
    void load();
  }, [load]);

  async function restoreNode(n: ArchivedInventoryNode) {
    const { data, error, response } = await api.POST("/admin/inventory/nodes/{id}/restore", {
      params: { path: { id: n.id } },
    });
    if (response.ok && data) {
      flash.success(`${data.code || data.name} restored.`);
      await Promise.all([load(), loadArchived()]);
      return;
    }
    const msg = serverMessage(error) ?? "Couldn't restore that location.";
    const field = serverField(error);
    if (response.status === 400 && (field === "slug" || field === "code")) {
      setRestoreConflict({
        id: n.id,
        currentValue: field === "slug" ? n.slug : n.code,
        message: msg,
        field,
      });
      return;
    }
    flash.error(msg);
  }

  async function restoreNodeWithValue(id: string, newValue: string): Promise<{ ok: true } | { ok: false; message: string }> {
    const field = restoreConflict?.field ?? "slug";
    const { data, error, response } = await api.POST("/admin/inventory/nodes/{id}/restore", {
      params: { path: { id } },
      body: field === "slug" ? { slug: newValue } : { code: newValue },
    });
    if (response.ok && data) {
      flash.success(`${data.code || data.name} restored.`);
      await Promise.all([load(), loadArchived()]);
      return { ok: true };
    }
    return { ok: false, message: serverMessage(error) ?? "Couldn't restore that location." };
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    fe.clearAll();
    if (!name.trim()) {
      fe.setFieldError("name", "Give the location a name.");
      return;
    }
    setBusy(true);
    const s = slug.trim().toLowerCase();
    await apiCall(() => api.POST("/admin/inventory", { body: s ? { name: name.trim(), slug: s } : { name: name.trim() } }), {
      flash,
      success: "Location created.",
      onSuccess: (root) => {
        if (root) nav(`/console/inventory/${root.slug || root.id}`);
      },
      onError: (_status, body) => {
        const f = serverField(body);
        if (f === "name" || f === "slug") {
          fe.setFieldError(f, serverMessage(body) ?? "Check this value.");
        }
        return false;
      },
    });
    setBusy(false);
  }

  return (
    <PageShell
      title="Locations"
      subtitle="The locations your permits sell: beaches, racks, docks and their spots. A location is also on the Locations tab of each permit that sells it."
      maxWidth="max-w-3xl"
    >
      <PermitsTabs value="locations" brand={brand} />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <Tabs
          label="Locations view"
          brand={brand}
          value={view}
          onChange={(k) => {
            setView(k);
            if (k === "archived") {
              setCreating(false);
              void loadArchived();
            }
          }}
          tabs={[
            { key: "active", label: "Active" },
            { key: "archived", label: "Archived" },
          ]}
        />
        {view === "active" && !creating && (
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => setCreating(true)}>
              New location
            </Button>
            <Link to="/console/inventory/import" className="rounded-lg border px-4 py-2 text-slate-600 hover:bg-slate-50">
              Import spots
            </Link>
          </div>
        )}
      </div>

      {view === "archived" ? (
        archived === null ? (
          <p className="text-sm text-slate-400">Loading…</p>
        ) : archived.length === 0 ? (
          <p className="rounded-xl border bg-white px-4 py-3 text-sm text-slate-400">No archived locations or spots.</p>
        ) : (
          <ul className="divide-y rounded-xl border bg-white" aria-label="Archived locations">
            {archived.map((n) => (
              <li key={n.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <div className="font-medium text-slate-800">
                    {n.code ? `${n.code} · ${n.name}` : n.name}
                    {n.kind === "unit" && (
                      <span className="ml-2 rounded-sm bg-slate-100 px-1.5 py-0.5 text-xs font-normal text-slate-600">Spot</span>
                    )}
                  </div>
                  <div className="text-xs text-slate-400">
                    {n.parentLabel
                      ? `Inside ${n.parentLabel}`
                      : `Top-level location${n.slug ? ` · Link: ${n.slug}` : ""}`}
                    {n.parentArchived && " · Parent archived"}
                    {` · Removed ${formatMoment(n.removedAt)}`}
                  </div>
                </div>
                <Button type="button" variant="secondary" size="sm" onClick={() => void restoreNode(n)}>
                  Restore
                </Button>
              </li>
            ))}
          </ul>
        )
      ) : (
        <>
          {creating && (
            <div className="mb-4">
              <form onSubmit={create} className="rounded-xl border bg-white p-4 space-y-2" aria-label="New location">
                <label className="block text-sm">
                  <span className="block text-slate-600 mb-1">Name</span>
                  <input
                    id="inv-new-name"
                    autoFocus
                    className={`w-full rounded-sm border px-2 py-1 ${fieldBorder(fe.errors.name)}`}
                    placeholder="Town Beach"
                    value={name}
                    onChange={(e) => {
                      fe.clearField("name");
                      setName(e.target.value);
                      if (!slugEdited) setSlug(slugify(e.target.value));
                    }}
                  />
                  <FieldError msg={fe.errors.name} />
                </label>
                <div className="text-sm">
                  <label className="block">
                    <span className="block text-slate-600 mb-1">Link</span>
                    <input
                      id="inv-new-slug"
                      className={`w-full rounded-sm border px-2 py-1 ${fieldBorder(fe.errors.slug)}`}
                      placeholder="town-beach"
                      value={slug}
                      onChange={(e) => {
                        fe.clearField("slug");
                        setSlugEdited(true);
                        setSlug(e.target.value);
                      }}
                    />
                  </label>
                  <span className="block text-xs text-slate-500 mt-1">The public page is /inventory/{slug.trim() || "…"}.</span>
                  <FieldError msg={fe.errors.slug} />
                </div>
                <div className="flex gap-2">
                  <Button type="submit" size="sm" disabled={busy}>
                    {busy ? "Creating…" : "Create"}
                  </Button>
                  <Button type="button" size="sm" variant="secondary" onClick={() => setCreating(false)}>
                    Cancel
                  </Button>
                </div>
              </form>
            </div>
          )}

          {loadError ? (
            <p className="text-sm text-slate-500">Couldn't load the locations. Please try again.</p>
          ) : roots == null ? (
            <p className="text-sm text-slate-400">Loading…</p>
          ) : roots.length === 0 ? (
            <p className="text-sm text-slate-500">No locations yet. Start one with "New location".</p>
          ) : (
            <ul className="divide-y rounded-xl border bg-white">
              {roots.map((r) => (
                <RowLink key={r.id} to={`/console/inventory/${r.slug || r.id}`}>
                  <span className="font-medium" style={{ color: brand }}>
                    {r.name}
                  </span>
                  <span className="ml-2 text-sm text-slate-500">
                    {roomText({ ...r, kind: "group", status: null, capacity: 0 })}
                  </span>
                  {!r.active && <span className="ml-2 rounded-sm bg-slate-100 px-1.5 py-0.5 text-xs text-slate-500">Retired</span>}
                </RowLink>
              ))}
            </ul>
          )}
        </>
      )}

      {restoreConflict && (
        <RestoreConflictDialog
          itemType={restoreConflict.field === "slug" ? "location" : "spot"}
          fieldLabel={restoreConflict.field === "slug" ? "Link" : "Code"}
          conflict={restoreConflict}
          maxLength={restoreConflict.field === "slug" ? 80 : 50}
          onRestore={restoreNodeWithValue}
          onClose={() => setRestoreConflict(null)}
        />
      )}
    </PageShell>
  );
}
