import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import type { InventoryRoot } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverField, serverMessage } from "../lib/apiCall";
import { useFormErrors, fieldBorder, FieldError } from "../lib/formErrors";
import { PageShell } from "../ui/PageShell";
import { Button } from "../ui/Button";
import { RowLink } from "../ui/RowLink";
import { slugify } from "../lib/slugify";
import { roomText } from "../inventory/tree";
import { PermitsTabs } from "../inventory/PermitsTabs";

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

  useEffect(() => {
    void load();
  }, [load]);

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
      <div className="mb-4">
        {creating ? (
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
        ) : (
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
    </PageShell>
  );
}
