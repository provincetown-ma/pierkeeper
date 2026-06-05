import { useCallback, useEffect, useState, type FormEvent } from "react";
import { usePageTitle } from "../usePageTitle";
import { Link, useParams } from "react-router-dom";
import { api } from "../auth/csrf";
import { LocationPicker, DEFAULT_LOCATION, type LatLngZoom } from "../map/LocationPicker";

type Domain = { id: string; hostname: string; isPrimary: boolean };
type Admin = { id: string; email: string; status: string; emailVerified: boolean };
type Location = { centerLat: number; centerLng: number; zoom: number };
type Detail = {
  id: string;
  slug: string;
  name: string;
  primaryColor: string;
  logoUrl?: string | null;
  domains: Domain[];
  admins: Admin[];
  location?: Location | null;
};

const BRAND = "#0f172a";

export default function Municipality() {
  usePageTitle("Municipality");
  const { slug = "" } = useParams();
  const [m, setM] = useState<Detail | null>(null);
  const [msg, setMsg] = useState("");

  // branding form
  const [name, setName] = useState("");
  const [color, setColor] = useState("#0ea5e9");
  const [logoUrl, setLogoUrl] = useState("");
  // add-domain / invite forms
  const [newHost, setNewHost] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  // harbor location (start view)
  const [loc, setLoc] = useState<LatLngZoom>(DEFAULT_LOCATION);
  const [locStatus, setLocStatus] = useState<"" | "saving" | "saved" | "error">("");

  const load = useCallback(async () => {
    const { data, response } = await api.GET("/admin/tenants/by-slug/{slug}", { params: { path: { slug } } });
    if (response.status !== 200 || !data) {
      setMsg("Municipality not found.");
      return;
    }
    const d = data as Detail;
    setM(d);
    setName(d.name);
    setColor(d.primaryColor);
    setLogoUrl(d.logoUrl ?? "");
    setLoc(d.location ?? DEFAULT_LOCATION);
  }, [slug]);

  async function saveLocation() {
    if (!m) return;
    setMsg("");
    setLocStatus("saving");
    const { response } = await api.PUT("/admin/tenants/{id}/location", {
      params: { path: { id: m.id } },
      body: { centerLat: loc.centerLat, centerLng: loc.centerLng, zoom: loc.zoom },
    });
    if (response.status === 204) {
      setLocStatus("saved");
      await load();
      window.setTimeout(() => setLocStatus(""), 3000);
    } else {
      setLocStatus("error");
    }
  }

  useEffect(() => {
    void load();
  }, [load]);

  async function saveBranding(e: FormEvent) {
    e.preventDefault();
    if (!m) return;
    setMsg("");
    const { response } = await api.PATCH("/admin/tenants/{id}", {
      params: { path: { id: m.id } },
      body: { name, primaryColor: color, ...(logoUrl.trim() ? { logoUrl: logoUrl.trim() } : {}) },
    });
    setMsg(response.status === 200 ? "Branding saved." : "Could not save branding.");
    await load();
  }

  async function addDomain(e: FormEvent) {
    e.preventDefault();
    if (!m) return;
    setMsg("");
    const { response } = await api.POST("/admin/tenants/{id}/domains", {
      params: { path: { id: m.id } },
      body: { hostname: newHost.trim(), isPrimary: !m.domains.length },
    });
    if (response.status === 200) {
      setNewHost("");
    } else if (response.status === 409) {
      setMsg("That hostname is already in use.");
    } else if (response.status === 400) {
      setMsg("Invalid hostname.");
    } else {
      setMsg("Could not add hostname.");
    }
    await load();
  }

  async function makePrimary(domainId: string) {
    if (!m) return;
    await api.POST("/admin/tenants/{id}/domains/{domainId}/primary", { params: { path: { id: m.id, domainId } } });
    await load();
  }

  async function removeDomain(domainId: string) {
    if (!m) return;
    await api.DELETE("/admin/tenants/{id}/domains/{domainId}", { params: { path: { id: m.id, domainId } } });
    await load();
  }

  async function invite(e: FormEvent) {
    e.preventDefault();
    setMsg("");
    if (!m) return;
    const { response } = await api.POST("/admin/users", { body: { email: inviteEmail, tenantSlug: m.slug } });
    if (response.status === 200) {
      setInviteEmail("");
      setMsg("Admin invited — a set-password link was emailed.");
    } else if (response.status === 409) {
      setMsg("That email already has an account in this municipality.");
    } else {
      setMsg("Could not invite admin.");
    }
    await load();
  }

  if (!m) {
    return (
      <main className="min-h-screen grid place-items-center bg-slate-50 text-slate-400">
        {msg || "Loading…"}
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-slate-50 p-6">
      <div className="max-w-2xl mx-auto space-y-6">
        <div>
          <Link to="/admin/municipalities" className="text-sm text-slate-400 hover:text-slate-600">← Municipalities</Link>
          <h1 className="text-2xl font-bold mt-2 flex items-center gap-2" style={{ color: BRAND }}>
            <span className="inline-block w-4 h-4 rounded-full" style={{ background: m.primaryColor }} />
            {m.name}
          </h1>
          <div className="text-sm text-slate-400">slug: {m.slug}</div>
        </div>

        {msg && <div className="rounded-lg bg-slate-100 text-slate-700 px-3 py-2 text-sm">{msg}</div>}

        {/* Branding */}
        <form onSubmit={saveBranding} className="rounded-xl border bg-white p-5 space-y-4">
          <h2 className="font-semibold text-slate-700">Branding</h2>
          <label className="block">
            <span className="block text-sm text-slate-600 mb-1">Name</span>
            <input className="w-full rounded-lg border border-slate-300 px-3 py-2" value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <div className="flex gap-4 items-end">
            <label className="block">
              <span className="block text-sm text-slate-600 mb-1">Brand color</span>
              <input type="color" className="h-10 w-20 rounded border border-slate-300" value={color} onChange={(e) => setColor(e.target.value)} />
            </label>
            <label className="block flex-1">
              <span className="block text-sm text-slate-600 mb-1">Logo URL (optional)</span>
              <input className="w-full rounded-lg border border-slate-300 px-3 py-2" value={logoUrl} onChange={(e) => setLogoUrl(e.target.value)} placeholder="https://…" />
            </label>
          </div>
          <button className="rounded-lg px-4 py-2 text-white font-medium" style={{ background: BRAND }}>Save branding</button>
        </form>

        {/* Location */}
        <div className="rounded-xl border bg-white p-5 space-y-3">
          <h2 className="font-semibold text-slate-700">Harbor location</h2>
          <p className="text-xs text-slate-400">Pan &amp; zoom so the pin sits over the harbor; this sets the map's starting view for this municipality.</p>
          <LocationPicker value={loc} onChange={setLoc} height={300} />
          <div className="flex items-center gap-3">
            <button
              onClick={() => void saveLocation()}
              disabled={locStatus === "saving"}
              className="rounded-lg px-4 py-2 text-white font-medium disabled:opacity-60"
              style={{ background: BRAND }}
            >
              {locStatus === "saving" ? "Saving…" : "Save location"}
            </button>
            {locStatus === "saved" && <span className="text-sm font-medium text-green-600">✓ Saved</span>}
            {locStatus === "error" && <span className="text-sm font-medium text-red-600">Couldn't save — try again</span>}
          </div>
        </div>

        {/* Domains */}
        <div className="rounded-xl border bg-white p-5 space-y-4">
          <h2 className="font-semibold text-slate-700">Domains</h2>
          <p className="text-xs text-slate-400">
            The hostname resolves this municipality. Making it reachable also needs DNS + a Railway
            custom domain (in dev, use a <code>*.localhost</code> host).
          </p>
          <ul className="divide-y border rounded-lg">
            {m.domains.map((d) => (
              <li key={d.id} className="flex items-center justify-between px-3 py-2">
                <span className="text-slate-800">
                  {d.hostname}
                  {d.isPrimary && <span className="ml-2 text-xs rounded bg-slate-200 px-2 py-0.5 text-slate-600">primary</span>}
                </span>
                <span className="flex gap-3 text-sm">
                  {!d.isPrimary && <button onClick={() => void makePrimary(d.id)} className="hover:underline" style={{ color: BRAND }}>Make primary</button>}
                  <button onClick={() => void removeDomain(d.id)} className="text-red-600 hover:underline">Remove</button>
                </span>
              </li>
            ))}
            {m.domains.length === 0 && <li className="px-3 py-2 text-slate-400 text-sm">No domains yet.</li>}
          </ul>
          <form onSubmit={addDomain} className="flex gap-2 items-end">
            <label className="flex-1">
              <span className="block text-sm text-slate-600 mb-1">Add hostname</span>
              <input required className="w-full rounded-lg border border-slate-300 px-3 py-2" value={newHost} onChange={(e) => setNewHost(e.target.value)} placeholder="provincetown.localhost" />
            </label>
            <button className="rounded-lg px-3 py-2 text-white" style={{ background: BRAND }}>Add</button>
          </form>
        </div>

        {/* Admins */}
        <div className="rounded-xl border bg-white p-5 space-y-4">
          <h2 className="font-semibold text-slate-700">Admins</h2>
          <ul className="divide-y border rounded-lg">
            {m.admins.map((a) => (
              <li key={a.id} className="flex items-center justify-between px-3 py-2">
                <span className="text-slate-800">{a.email}</span>
                <span className="text-xs text-slate-400">{a.status}{a.emailVerified ? " · verified" : " · unverified"}</span>
              </li>
            ))}
            {m.admins.length === 0 && <li className="px-3 py-2 text-slate-400 text-sm">No admins yet.</li>}
          </ul>
          <form onSubmit={invite} className="flex gap-2 items-end">
            <label className="flex-1">
              <span className="block text-sm text-slate-600 mb-1">Invite admin (email)</span>
              <input type="email" required className="w-full rounded-lg border border-slate-300 px-3 py-2" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} />
            </label>
            <button className="rounded-lg px-3 py-2 text-white" style={{ background: BRAND }}>Invite</button>
          </form>
        </div>
      </div>
    </main>
  );
}
