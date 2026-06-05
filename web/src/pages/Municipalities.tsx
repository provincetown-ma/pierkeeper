import { useCallback, useEffect, useState, type FormEvent } from "react";
import { usePageTitle } from "../usePageTitle";
import { Link } from "react-router-dom";
import { api } from "../auth/csrf";
import { useAuth } from "../auth/AuthProvider";
import { LocationPicker, DEFAULT_LOCATION, type LatLngZoom } from "../map/LocationPicker";

// Platform console (apex, super-admin): list municipalities + create new ones.
type Municipality = {
  id: string;
  slug: string;
  name: string;
  primaryColor: string;
  logoUrl?: string | null;
  domains: string[];
  createdAt: string;
};

const BRAND = "#0f172a"; // platform (apex) brand; municipalities carry their own color

export default function Municipalities() {
  usePageTitle("Municipalities");
  const { me, logout } = useAuth();
  const [rows, setRows] = useState<Municipality[]>([]);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [primaryColor, setPrimaryColor] = useState("#0ea5e9");
  const [hostname, setHostname] = useState("");
  const [loc, setLoc] = useState<LatLngZoom>(DEFAULT_LOCATION);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data } = await api.GET("/admin/tenants");
    setRows(((data as Municipality[]) ?? []).slice());
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function create(e: FormEvent) {
    e.preventDefault();
    setMsg("");
    setBusy(true);
    const { response } = await api.POST("/admin/tenants", {
      body: {
        name,
        slug,
        primaryColor,
        ...(hostname.trim() ? { hostname: hostname.trim() } : {}),
        location: { centerLat: loc.centerLat, centerLng: loc.centerLng, zoom: loc.zoom },
      },
    });
    setBusy(false);
    if (response.status === 200) {
      setName("");
      setSlug("");
      setHostname("");
      setMsg("Municipality created.");
      await load();
    } else if (response.status === 409) {
      setMsg("That slug or hostname is already in use.");
    } else if (response.status === 400) {
      setMsg("Invalid slug or hostname. Slug must be lowercase letters, numbers, and hyphens.");
    } else {
      setMsg("Could not create municipality.");
    }
  }

  return (
    <main className="min-h-screen bg-slate-50 p-6">
      <div className="max-w-3xl mx-auto">
        <div className="flex items-center justify-between text-sm text-slate-500">
          <span>{me ? <>Signed in as <span className="font-medium">{me.email}</span></> : null}</span>
          <button onClick={() => void logout()} className="hover:underline">Sign out</button>
        </div>
        <h1 className="text-2xl font-bold mt-2 mb-6" style={{ color: BRAND }}>Municipalities</h1>

        {msg && <div className="rounded-lg bg-slate-100 text-slate-700 px-3 py-2 text-sm mb-4">{msg}</div>}

        <form onSubmit={create} className="mb-8 rounded-xl border bg-white p-5 grid grid-cols-2 gap-4">
          <h2 className="col-span-2 font-semibold text-slate-700">New municipality</h2>
          <label className="block">
            <span className="block text-sm text-slate-600 mb-1">Name</span>
            <input required className="w-full rounded-lg border border-slate-300 px-3 py-2" value={name} onChange={(e) => setName(e.target.value)} placeholder="Provincetown Harbor" />
          </label>
          <label className="block">
            <span className="block text-sm text-slate-600 mb-1">Slug (immutable)</span>
            <input required className="w-full rounded-lg border border-slate-300 px-3 py-2" value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="ptown" />
          </label>
          <label className="block">
            <span className="block text-sm text-slate-600 mb-1">Brand color</span>
            <input type="color" className="h-10 w-20 rounded border border-slate-300" value={primaryColor} onChange={(e) => setPrimaryColor(e.target.value)} />
          </label>
          <label className="block">
            <span className="block text-sm text-slate-600 mb-1">First hostname (optional)</span>
            <input className="w-full rounded-lg border border-slate-300 px-3 py-2" value={hostname} onChange={(e) => setHostname(e.target.value)} placeholder="provincetown.localhost" />
          </label>
          <div className="col-span-2">
            <span className="block text-sm text-slate-600 mb-1">Harbor location — pan &amp; zoom so the pin sits over the harbor</span>
            <LocationPicker value={loc} onChange={setLoc} height={260} />
          </div>
          <div className="col-span-2">
            <button disabled={busy} className="rounded-lg px-4 py-2 text-white font-medium disabled:opacity-60" style={{ background: BRAND }}>
              {busy ? "Creating…" : "Create municipality"}
            </button>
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
              <Link to={`/admin/municipalities/${m.slug}`} className="text-sm hover:underline" style={{ color: BRAND }}>Manage →</Link>
            </li>
          ))}
          {rows.length === 0 && <li className="px-4 py-3 text-slate-400 text-sm">No municipalities yet. Create one above.</li>}
        </ul>
      </div>
    </main>
  );
}
