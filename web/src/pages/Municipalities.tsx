import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { Link } from "react-router-dom";
import { api } from "../auth/csrf";
import { useAuth } from "../auth/AuthProvider";
import { LocationPicker, DEFAULT_LOCATION, type LatLngZoom } from "../map/LocationPicker";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { useFormErrors } from "../lib/formErrors";
import { PageShell } from "../ui/PageShell";
import { TextField } from "../ui/TextField";
import { Button } from "../ui/Button";

// Platform console (apex, super-admin): list municipalities + create new ones.
type Municipality = components["schemas"]["Municipality"];

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export default function Municipalities() {
  usePageTitle("Municipalities");
  const { me, logout } = useAuth();
  const flash = useFlash();
  const fe = useFormErrors();
  const [rows, setRows] = useState<Municipality[]>([]);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [primaryColor, setPrimaryColor] = useState("#0ea5e9");
  const [hostname, setHostname] = useState("");
  const [loc, setLoc] = useState<LatLngZoom>(DEFAULT_LOCATION);
  const [busy, setBusy] = useState(false);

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
    const trimmedHost = hostname.trim();
    if (!name.trim()) errs.name = "Name is required.";
    if (!trimmedSlug) errs.slug = "Slug is required.";
    else if (!SLUG_RE.test(trimmedSlug)) errs.slug = "Use lowercase letters, numbers, and hyphens.";
    if (trimmedHost && !/^[a-z0-9.-]+$/.test(trimmedHost)) errs.hostname = "Enter a valid hostname.";

    if (Object.keys(errs).length > 0) {
      for (const [k, v] of Object.entries(errs)) fe.setFieldError(k, v);
      flash.error("Please fix the highlighted fields.");
      const order = ["name", "slug", "hostname"];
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
            ...(trimmedHost ? { hostname: trimmedHost } : {}),
            location: { centerLat: loc.centerLat, centerLng: loc.centerLng, zoom: loc.zoom },
          },
        }),
      {
        flash,
        success: "Municipality created.",
        errors: {
          400: "Invalid slug or hostname. Slug must be lowercase letters, numbers, and hyphens.",
          409: "That slug or hostname is already in use.",
        },
        onSuccess: () => {
          setName("");
          setSlug("");
          setHostname("");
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
      <div className="flex items-center justify-between text-sm text-slate-500 mb-6">
        <span>{me ? <>Signed in as <span className="font-medium">{me.email}</span></> : null}</span>
        <button onClick={() => void logout()} className="hover:underline">Sign out</button>
      </div>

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
          placeholder="ptown"
          error={fe.errors.slug}
        />
        <label className="block mb-4">
          <span className="block text-sm font-medium text-slate-700 mb-1">Brand color</span>
          <input type="color" className="h-10 w-20 rounded border border-slate-300" value={primaryColor} onChange={(e) => setPrimaryColor(e.target.value)} />
        </label>
        <TextField
          label="First hostname (optional)"
          id="muni-hostname"
          value={hostname}
          onChange={(e) => { fe.clearField("hostname"); setHostname(e.target.value); }}
          placeholder="provincetown.localhost"
          error={fe.errors.hostname}
        />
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
          <li key={m.id} className="flex items-center justify-between px-4 py-3">
            <div className="flex items-center gap-3">
              <span className="inline-block w-3 h-3 rounded-full" style={{ background: m.primaryColor }} />
              <div>
                <Link to={`/admin/municipalities/${m.slug}`} className="font-medium text-slate-800 hover:underline">{m.name}</Link>
                <div className="text-xs text-slate-400">
                  {m.slug} · {m.domains.length ? m.domains.join(", ") : "no domains yet"}
                </div>
              </div>
            </div>
            <Link to={`/admin/municipalities/${m.slug}`} className="text-sm text-slate-600 hover:underline">Manage →</Link>
          </li>
        ))}
        {rows.length === 0 && <li className="px-4 py-3 text-slate-400 text-sm">No municipalities yet. Create one above.</li>}
      </ul>
    </PageShell>
  );
}
