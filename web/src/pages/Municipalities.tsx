import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useAuth } from "../auth/AuthProvider";
import { LocationPicker, DEFAULT_LOCATION, type LatLngZoom } from "../map/LocationPicker";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverField, serverMessage } from "../lib/apiCall";
import { appHost } from "../lib/appBase";
import { useFormErrors } from "../lib/formErrors";
import { PageShell } from "../ui/PageShell";
import { RowLink } from "../ui/RowLink";
import { ContextLink } from "../tenant/ContextLink";
import { TextField } from "../ui/TextField";
import { Button } from "../ui/Button";

// Platform console (apex, super-admin): list municipalities + create new ones.
type Municipality = components["schemas"]["Municipality"];

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export default function Municipalities() {
  usePageTitle("Municipalities");
  const flash = useFlash();
  const fe = useFormErrors();
  const [rows, setRows] = useState<Municipality[]>([]);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [primaryColor, setPrimaryColor] = useState("#0ea5e9");
  const [loc, setLoc] = useState<LatLngZoom>(DEFAULT_LOCATION);
  const [busy, setBusy] = useState(false);
  const { fetchMemberships } = useAuth();
  // The towns where this super user holds an admin grant: quick links to the queue of each.
  const [adminTowns, setAdminTowns] = useState<{ slug: string; name: string }[]>([]);

  useEffect(() => {
    let cancelled = false;
    void fetchMemberships().then((ml) => {
      if (!cancelled) setAdminTowns((ml?.municipalities ?? []).filter((m) => m.role === "admin"));
    });
    return () => {
      cancelled = true;
    };
    // Run once on mount: the auth-context fns are recreated each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const load = useCallback(async () => {
    const { data } = await api.GET("/admin/tenants");
    setRows((data ?? []).slice());
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function create(e: FormEvent) {
    e.preventDefault();
    fe.clearAll();

    // Validate the required fields up front → inline field errors. React state is
    // async, so we collect into a local object, mirror into fe, and gate the call.
    const errs: Record<string, string> = {};
    const trimmedSlug = slug.trim();
    if (!name.trim()) errs.name = "Name is required.";
    if (!trimmedSlug) errs.slug = "Slug is required.";
    else if (!SLUG_RE.test(trimmedSlug)) errs.slug = "Use lowercase letters, numbers, and hyphens.";

    if (Object.keys(errs).length > 0) {
      for (const [k, v] of Object.entries(errs)) fe.setFieldError(k, v);
      flash.error("Please fix the highlighted fields.");
      const order = ["name", "slug"];
      const firstKey = order.find((k) => k in errs);
      if (firstKey) {
        const el = document.getElementById(`muni-${firstKey}`);
        el?.scrollIntoView({ block: "center" });
        el?.focus();
      }
      return;
    }

    setBusy(true);
    await apiCall(
      () =>
        api.POST("/admin/tenants", {
          body: {
            name: name.trim(),
            slug: trimmedSlug,
            primaryColor,
            location: { centerLat: loc.centerLat, centerLng: loc.centerLng, zoom: loc.zoom },
          },
        }),
      {
        flash,
        success: "Municipality created.",
        errors: {
          409: "That slug is already in use.",
        },
        // A 400 names the field and says why (an invalid or reserved slug): show it inline.
        onError: (status, body) => {
          const field = status === 400 ? serverField(body) : undefined;
          const message = serverMessage(body);
          if (field === "slug" && message) {
            fe.setFieldError("slug", message);
            return true;
          }
          return false;
        },
        onSuccess: () => {
          setName("");
          setSlug("");
          void load();
        },
      },
    );
    setBusy(false);
  }

  return (
    <PageShell
      title="Municipalities"
      subtitle="Create and manage the municipalities on the platform."
      maxWidth="max-w-3xl"
    >
      {adminTowns.length > 0 && (
        <section aria-label="Your towns" className="mb-8">
          <h2 className="mb-2 font-semibold text-slate-700">Towns you administer</h2>
          <ul className="flex flex-wrap gap-2">
            {adminTowns.map((t) => (
              <li key={t.slug}>
                <ContextLink
                  href={`/${t.slug}/console/permits?tab=queue`}
                  className="inline-block rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm hover:bg-slate-50"
                >
                  {t.name} admin queue
                </ContextLink>
              </li>
            ))}
          </ul>
        </section>
      )}
      <form onSubmit={create} className="mb-8 rounded-xl border bg-white p-5 grid grid-cols-2 gap-4">
        <h2 className="col-span-2 font-semibold text-slate-700">New municipality</h2>
        <TextField
          label="Name"
          id="muni-name"
          required
          value={name}
          onChange={(e) => { fe.clearField("name"); setName(e.target.value); }}
          placeholder="Provincetown Harbor"
          error={fe.errors.name}
        />
        <TextField
          label="Slug (immutable)"
          id="muni-slug"
          required
          value={slug}
          onChange={(e) => { fe.clearField("slug"); setSlug(e.target.value); }}
          placeholder="provincetown"
          error={fe.errors.slug}
        />
        <label className="block mb-4">
          <span className="block text-sm font-medium text-slate-700 mb-1">Brand color</span>
          <input type="color" className="h-10 w-20 rounded-sm border border-slate-300" value={primaryColor} onChange={(e) => setPrimaryColor(e.target.value)} />
        </label>
        <div className="col-span-2">
          <span className="block text-sm text-slate-600 mb-1">Harbor location — pan &amp; zoom so the pin sits over the harbor</span>
          <LocationPicker value={loc} onChange={setLoc} height={260} />
        </div>
        <div className="col-span-2">
          <Button disabled={busy}>{busy ? "Creating…" : "Create municipality"}</Button>
        </div>
      </form>

      <ul className="divide-y rounded-xl border bg-white">
        {rows.map((m) => (
          <RowLink
            key={m.id}
            to={`/console/municipalities/${m.slug}`}
            actions={
              <ContextLink href={`/${m.slug}`} className="text-xs text-slate-500 hover:underline">
                {appHost()}/{m.slug}
              </ContextLink>
            }
          >
            <div className="flex items-center gap-3">
              <span className="inline-block w-3 h-3 rounded-full shrink-0" style={{ background: m.primaryColor }} />
              <div>
                <div className="font-medium text-slate-800">{m.name}</div>
                <div className="text-xs text-slate-400">{m.slug}</div>
              </div>
            </div>
          </RowLink>
        ))}
        {rows.length === 0 && <li className="px-4 py-3 text-slate-400 text-sm">No municipalities yet. Create one above.</li>}
      </ul>
    </PageShell>
  );
}
