import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { useParams } from "react-router-dom";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { LocationPicker, DEFAULT_LOCATION, type LatLngZoom } from "../map/LocationPicker";
import { apiCall } from "../lib/apiCall";
import { useFormErrors } from "../lib/formErrors";
import { PageShell } from "../ui/PageShell";
import { TextField } from "../ui/TextField";
import { Button } from "../ui/Button";
import { useBrand } from "../auth/ui";

type Detail = components["schemas"]["MunicipalityDetail"];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HOST_RE = /^[a-z0-9.-]+$/;

export default function Municipality() {
  usePageTitle("Municipality");
  const { slug = "" } = useParams();
  const flash = useFlash();
  const brand = useBrand();
  const fe = useFormErrors();
  const [m, setM] = useState<Detail | null>(null);
  // Terminal not-found flag: drives the page body when `m` is null. NOT a flash —
  // routing it through flash would leave the body stuck on "Loading…".
  const [notFound, setNotFound] = useState(false);

  // branding form
  const [name, setName] = useState("");
  const [color, setColor] = useState("#0ea5e9");
  const [logoUrl, setLogoUrl] = useState("");
  // add-domain / invite forms
  const [newHost, setNewHost] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  // harbor location (start view)
  const [loc, setLoc] = useState<LatLngZoom>(DEFAULT_LOCATION);
  const [locSaving, setLocSaving] = useState(false);

  const load = useCallback(async () => {
    const { data, response } = await api.GET("/admin/tenants/by-slug/{slug}", { params: { path: { slug } } });
    if (response.status !== 200 || !data) {
      setNotFound(true);
      return;
    }
    setM(data);
    setName(data.name);
    setColor(data.primaryColor);
    setLogoUrl(data.logoUrl ?? "");
    setLoc(data.location ?? DEFAULT_LOCATION);
  }, [slug]);

  async function saveLocation() {
    if (!m) return;
    setLocSaving(true);
    await apiCall(
      () =>
        api.PUT("/admin/tenants/{id}/location", {
          params: { path: { id: m.id } },
          body: { centerLat: loc.centerLat, centerLng: loc.centerLng, zoom: loc.zoom },
        }),
      { flash, success: "Harbor location saved.", onSuccess: () => void load() },
    );
    setLocSaving(false);
  }

  useEffect(() => {
    void load();
  }, [load]);

  async function saveBranding(e: FormEvent) {
    e.preventDefault();
    if (!m) return;
    fe.clearField("brandName");
    if (!name.trim()) {
      fe.setFieldError("brandName", "Name is required.");
      flash.error("Please fix the highlighted fields.");
      return;
    }
    await apiCall(
      () =>
        api.PATCH("/admin/tenants/{id}", {
          params: { path: { id: m.id } },
          body: { name: name.trim(), primaryColor: color, ...(logoUrl.trim() ? { logoUrl: logoUrl.trim() } : {}) },
        }),
      { flash, success: "Branding saved.", onSuccess: () => void load() },
    );
  }

  async function addDomain(e: FormEvent) {
    e.preventDefault();
    if (!m) return;
    fe.clearField("newHost");
    const host = newHost.trim();
    if (!host) {
      fe.setFieldError("newHost", "Hostname is required.");
      return;
    }
    if (!HOST_RE.test(host)) {
      fe.setFieldError("newHost", "Enter a valid hostname.");
      return;
    }
    await apiCall(
      () =>
        api.POST("/admin/tenants/{id}/domains", {
          params: { path: { id: m.id } },
          body: { hostname: host, isPrimary: !m.domains.length },
        }),
      {
        flash,
        errors: { 409: "That hostname is already in use.", 400: "Invalid hostname." },
        onSuccess: () => {
          setNewHost("");
          void load();
        },
        onError: () => {
          void load();
          return false;
        },
      },
    );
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
    if (!m) return;
    fe.clearField("inviteEmail");
    if (!EMAIL_RE.test(inviteEmail.trim())) {
      fe.setFieldError("inviteEmail", "Enter a valid email address.");
      return;
    }
    await apiCall(
      () => api.POST("/admin/users", { body: { email: inviteEmail.trim(), tenantSlug: m.slug } }),
      {
        flash,
        success: "Admin invited — a set-password link was emailed.",
        errors: { 409: "That email already has an account in this municipality." },
        onSuccess: () => {
          setInviteEmail("");
          void load();
        },
      },
    );
  }

  // Terminal not-found / loading body. Stays inline (NOT PageShell-wrapped): it
  // renders off the local `notFound` state, not flash.
  if (!m) {
    return (
      <main className="min-h-screen grid place-items-center bg-slate-50 text-slate-400">
        {notFound ? "Municipality not found." : "Loading…"}
      </main>
    );
  }

  return (
    <PageShell
      title={m.name}
      backLink={{ to: "/admin/municipalities", label: "Municipalities" }}
      maxWidth="max-w-2xl"
    >
      <div className="-mt-7 mb-6 flex items-center gap-2">
        <span className="inline-block w-4 h-4 rounded-full" style={{ background: m.primaryColor }} />
        <span className="text-sm text-slate-400">slug: {m.slug}</span>
      </div>

      <div className="space-y-6">
        {/* Branding */}
        <form onSubmit={saveBranding} className="rounded-xl border bg-white p-5 space-y-4">
          <h2 className="font-semibold text-slate-700">Branding</h2>
          <TextField
            label="Name"
            id="muni-brandName"
            value={name}
            onChange={(e) => { fe.clearField("brandName"); setName(e.target.value); }}
            error={fe.errors.brandName}
          />
          <div className="flex gap-4 items-end">
            <label className="block">
              <span className="block text-sm text-slate-600 mb-1">Brand color</span>
              <input type="color" className="h-10 w-20 rounded border border-slate-300" value={color} onChange={(e) => setColor(e.target.value)} />
            </label>
            <div className="flex-1">
              <TextField
                label="Logo URL (optional)"
                value={logoUrl}
                onChange={(e) => setLogoUrl(e.target.value)}
                placeholder="https://…"
              />
            </div>
          </div>
          <Button type="submit">Save branding</Button>
        </form>

        {/* Location */}
        <div className="rounded-xl border bg-white p-5 space-y-3">
          <h2 className="font-semibold text-slate-700">Harbor location</h2>
          <p className="text-xs text-slate-400">Pan &amp; zoom so the pin sits over the harbor; this sets the map's starting view for this municipality.</p>
          <LocationPicker value={loc} onChange={setLoc} height={300} />
          <div className="flex items-center gap-3">
            <Button onClick={() => void saveLocation()} disabled={locSaving} className="disabled:opacity-60">
              {locSaving ? "Saving…" : "Save location"}
            </Button>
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
                  {!d.isPrimary && <button onClick={() => void makePrimary(d.id)} className="hover:underline" style={{ color: brand }}>Make primary</button>}
                  <button onClick={() => void removeDomain(d.id)} className="text-red-600 hover:underline">Remove</button>
                </span>
              </li>
            ))}
            {m.domains.length === 0 && <li className="px-3 py-2 text-slate-400 text-sm">No domains yet.</li>}
          </ul>
          <form onSubmit={addDomain} className="flex gap-2 items-start">
            <div className="flex-1">
              <TextField
                label="Add hostname"
                id="muni-newHost"
                value={newHost}
                onChange={(e) => { fe.clearField("newHost"); setNewHost(e.target.value); }}
                placeholder="provincetown.localhost"
                error={fe.errors.newHost}
              />
            </div>
            <Button type="submit" className="mt-7">Add</Button>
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
          <form onSubmit={invite} className="flex gap-2 items-start">
            <div className="flex-1">
              <TextField
                label="Invite admin (email)"
                id="muni-inviteEmail"
                type="email"
                value={inviteEmail}
                onChange={(e) => { fe.clearField("inviteEmail"); setInviteEmail(e.target.value); }}
                error={fe.errors.inviteEmail}
              />
            </div>
            <Button type="submit" className="mt-7">Invite</Button>
          </form>
        </div>
      </div>
    </PageShell>
  );
}
