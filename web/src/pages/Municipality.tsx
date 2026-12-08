import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { useParams } from "react-router";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { LocationPicker, DEFAULT_LOCATION, type LatLngZoom } from "../map/LocationPicker";
import { apiCall } from "../lib/apiCall";
import { appHost } from "../lib/appBase";
import { useFormErrors } from "../lib/formErrors";
import { PageShell } from "../ui/PageShell";
import { TextField } from "../ui/TextField";
import { Button } from "../ui/Button";
import { MunicipalityTown } from "./MunicipalityTown";
import { ContextLink } from "../tenant/ContextLink";
import { useAuth } from "../auth/AuthProvider";

type Detail = components["schemas"]["MunicipalityDetail"];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function Municipality() {
  usePageTitle("Municipality");
  const { slug = "" } = useParams();
  const flash = useFlash();
  const fe = useFormErrors();
  const { me } = useAuth();
  const [m, setM] = useState<Detail | null>(null);
  // Terminal not-found flag: drives the page body when `m` is null. NOT a flash —
  // routing it through flash would leave the body stuck on "Loading…".
  const [notFound, setNotFound] = useState(false);

  // branding form
  const [name, setName] = useState("");
  const [color, setColor] = useState("#0ea5e9");
  const [logoUrl, setLogoUrl] = useState("");
  // invite form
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

  // One grant call for the invite form and the "Add me as admin" button.
  async function grant(email: string, onDone?: () => void) {
    if (!m) return;
    await apiCall(() => api.POST("/admin/users", { body: { email, tenantSlug: m.slug } }), {
      flash,
      success: "Admin added.",
      errors: { 409: "That person is already an admin here." },
      onSuccess: () => {
        onDone?.();
        void load();
      },
    });
  }

  async function invite(e: FormEvent) {
    e.preventDefault();
    fe.clearField("inviteEmail");
    if (!EMAIL_RE.test(inviteEmail.trim())) {
      fe.setFieldError("inviteEmail", "Enter a valid email address.");
      return;
    }
    await grant(inviteEmail.trim(), () => setInviteEmail(""));
  }

  const myEmail = me?.email?.toLowerCase() ?? "";
  const iAmAdminHere = !!m && m.admins.some((a) => a.status === "active" && a.email.toLowerCase() === myEmail);
  const canAddMe = !!me?.isPlatformAdmin && myEmail !== "" && !iAmAdminHere;

  // Terminal not-found / loading body. Stays inline (NOT PageShell-wrapped): it
  // renders off the local `notFound` state, not flash.
  if (!m) {
    return (
      <main className="grid place-items-center py-24 text-slate-400">
        {notFound ? "Municipality not found." : "Loading…"}
      </main>
    );
  }

  return (
    <PageShell
      title={m.name}
      backLink={{ to: "/console/municipalities", label: "Municipalities" }}
      maxWidth="max-w-2xl"
    >
      <div className="mt-2 mb-6 flex items-center gap-2">
        <span className="inline-block w-4 h-4 rounded-full" style={{ background: m.primaryColor }} />
        <span className="text-sm text-slate-400">slug: {m.slug}</span>
      </div>
      <p className="mb-6 text-sm text-slate-600">
        Address: <ContextLink href={`/${m.slug}`} className="hover:underline">{appHost()}/{m.slug}</ContextLink>
      </p>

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
              <input type="color" className="h-10 w-20 rounded-sm border border-slate-300" value={color} onChange={(e) => setColor(e.target.value)} />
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

        {/* Town on the map (the Census town this municipality is) */}
        <MunicipalityTown key={m.town?.geoid ?? "none"} m={m} onSaved={setM} />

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
          {canAddMe && (
            <div className="flex items-center gap-3">
              <Button type="button" onClick={() => void grant(me!.email)}>Add me as admin</Button>
              <span className="text-xs text-slate-500">The grant is written to the platform audit log.</span>
            </div>
          )}
          <form onSubmit={invite} className="flex gap-2 items-start">
            <div className="flex-1">
              <TextField
                label="Give admin access (email)"
                id="muni-inviteEmail"
                type="email"
                value={inviteEmail}
                onChange={(e) => { fe.clearField("inviteEmail"); setInviteEmail(e.target.value); }}
                error={fe.errors.inviteEmail}
              />
            </div>
            <Button type="submit" className="mt-7">Give access</Button>
          </form>
        </div>
      </div>
    </PageShell>
  );
}
