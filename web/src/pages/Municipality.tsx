import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { useParams } from "react-router";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { LocationPicker, DEFAULT_LOCATION, type LatLngZoom } from "../map/LocationPicker";
import { apiCall, serverField, serverMessage } from "../lib/apiCall";
import { appHost } from "../lib/appBase";
import { useFormErrors } from "../lib/formErrors";
import { useAutosave } from "../lib/useAutosave";
import { PageShell } from "../ui/PageShell";
import { TextField } from "../ui/TextField";
import { Button } from "../ui/Button";
import { SaveStatus } from "../ui/SaveStatus";
import { MunicipalityTown } from "./MunicipalityTown";
import { ContextLink } from "../tenant/ContextLink";
import { useAuth } from "../auth/AuthProvider";

type Detail = components["schemas"]["MunicipalityDetail"];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function Municipality() {
  usePageTitle("Authority");
  const { slug = "" } = useParams();
  const flash = useFlash();
  const fe = useFormErrors();
  const { me } = useAuth();
  const [m, setM] = useState<Detail | null>(null);
  const mRef = useRef<Detail | null>(null);
  mRef.current = m;
  // Terminal not-found flag: drives the page body when `m` is null. NOT a flash —
  // routing it through flash would leave the body stuck on "Loading…".
  const [notFound, setNotFound] = useState(false);

  // branding form
  const [name, setName] = useState("");
  const [color, setColor] = useState("#0ea5e9");
  const [logoUrl, setLogoUrl] = useState("");
  const brandingRef = useRef({ name: "", color: "#0ea5e9", logoUrl: "" });
  const savedBrandingRef = useRef<{ name: string; color: string; logoUrl: string } | null>(null);
  // invite form
  const [inviteEmail, setInviteEmail] = useState("");
  // harbor location (start view)
  const [loc, setLoc] = useState<LatLngZoom>(DEFAULT_LOCATION);
  const locRef = useRef<LatLngZoom>(DEFAULT_LOCATION);
  const seededIdRef = useRef<string | null>(null);

  const validateBranding = useCallback((): boolean => {
    if (!brandingRef.current.name.trim()) {
      fe.setFieldError("brandName", "Name is required.");
      return false;
    }
    return true;
  }, [fe]);

  const saveBranding = useCallback(async () => {
    const current = mRef.current;
    if (!current) return { ok: true };
    const snap = brandingRef.current;
    const trimmedName = snap.name.trim();
    const trimmedLogo = snap.logoUrl.trim();
    const saved = savedBrandingRef.current;
    if (
      saved &&
      trimmedName === saved.name &&
      snap.color === saved.color &&
      trimmedLogo === saved.logoUrl
    ) {
      return { ok: true };
    }
    fe.clearField("brandName");
    fe.clearField("logoUrl");
    try {
      const res = await api.PATCH("/admin/tenants/{id}", {
        params: { path: { id: current.id } },
        body: {
          name: trimmedName,
          primaryColor: snap.color,
          ...(trimmedLogo || saved?.logoUrl ? { logoUrl: trimmedLogo } : {}),
        },
      });
      if (!res.response.ok || !res.data) {
        const msg = serverMessage(res.error) ?? "Could not save branding.";
        const field = serverField(res.error);
        if (field === "name" && msg) {
          fe.setFieldError("brandName", msg);
          return { ok: false, error: "Could not save branding." };
        }
        if (field === "logoUrl" && msg) {
          fe.setFieldError("logoUrl", msg);
          return { ok: false, error: "Could not save branding." };
        }
        return { ok: false, error: msg };
      }
      const nextSaved = {
        name: res.data.name,
        color: res.data.primaryColor,
        logoUrl: res.data.logoUrl ?? "",
      };
      savedBrandingRef.current = nextSaved;
      setM(res.data);
      if (
        brandingRef.current.name === snap.name &&
        brandingRef.current.color === snap.color &&
        brandingRef.current.logoUrl === snap.logoUrl
      ) {
        brandingRef.current = nextSaved;
        setName(nextSaved.name);
        setColor(nextSaved.color);
        setLogoUrl(nextSaved.logoUrl);
      }
      return { ok: true };
    } catch {
      return { ok: false, error: "Could not save branding." };
    }
  }, [fe]);

  const brandingAutosave = useAutosave({
    save: saveBranding,
    validate: validateBranding,
    enabled: !!m,
  });

  const saveLocation = useCallback(async () => {
    const current = mRef.current;
    if (!current) return { ok: true };
    const snap = locRef.current;
    try {
      const res = await api.PUT("/admin/tenants/{id}/location", {
        params: { path: { id: current.id } },
        body: { centerLat: snap.centerLat, centerLng: snap.centerLng, zoom: snap.zoom },
      });
      if (!res.response.ok) {
        return { ok: false, error: serverMessage(res.error) ?? "Could not save harbor location." };
      }
      return { ok: true };
    } catch {
      return { ok: false, error: "Could not save harbor location." };
    }
  }, []);

  const locAutosave = useAutosave({
    save: saveLocation,
    enabled: !!m,
  });

  const { reset: resetBranding } = brandingAutosave;
  const { reset: resetLoc } = locAutosave;

  const load = useCallback(async () => {
    const { data, response } = await api.GET("/admin/tenants/by-slug/{slug}", { params: { path: { slug } } });
    if (response.status !== 200 || !data) {
      setNotFound(true);
      return;
    }
    setM(data);
    if (seededIdRef.current !== data.id) {
      seededIdRef.current = data.id;
      const nextBranding = {
        name: data.name,
        color: data.primaryColor,
        logoUrl: data.logoUrl ?? "",
      };
      brandingRef.current = nextBranding;
      savedBrandingRef.current = nextBranding;
      setName(nextBranding.name);
      setColor(nextBranding.color);
      setLogoUrl(nextBranding.logoUrl);
      const nextLoc = data.location ?? DEFAULT_LOCATION;
      locRef.current = nextLoc;
      setLoc(nextLoc);
      resetBranding();
      resetLoc();
    }
  }, [resetBranding, resetLoc, slug]);

  const prevSlugRef = useRef(slug);
  useEffect(() => {
    if (prevSlugRef.current !== slug) {
      prevSlugRef.current = slug;
      seededIdRef.current = null;
      savedBrandingRef.current = null;
      setM(null);
      setNotFound(false);
      fe.clearAll();
      resetBranding();
      resetLoc();
    }
    void load();
  }, [fe, load, resetBranding, resetLoc, slug]);

  function handleLocationChange(next: LatLngZoom) {
    const prev = locRef.current;
    if (prev.centerLat === next.centerLat && prev.centerLng === next.centerLng && prev.zoom === next.zoom) {
      return;
    }
    locRef.current = next;
    setLoc(next);
    void locAutosave.saveNow();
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
        {notFound ? "Authority not found." : "Loading…"}
      </main>
    );
  }

  return (
    <PageShell
      title={m.name}
      backLink={{ to: "/console/authorities", label: "Authority" }}
      maxWidth="max-w-none"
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
        <form
          aria-label="Branding"
          onSubmit={(e) => {
            e.preventDefault();
            void brandingAutosave.flush();
          }}
          className="rounded-xl border bg-white p-5 space-y-4"
        >
          <h2 className="font-semibold text-slate-700">Branding</h2>
          <TextField
            label="Name"
            id="muni-brandName"
            value={name}
            onChange={(e) => {
              const val = e.target.value;
              brandingRef.current = { ...brandingRef.current, name: val };
              setName(val);
              if (!val.trim()) {
                fe.setFieldError("brandName", "Name is required.");
                if (brandingAutosave.status === "saved" || brandingAutosave.status === "pending") {
                  brandingAutosave.reset();
                }
              } else {
                fe.clearField("brandName");
                brandingAutosave.schedule();
              }
            }}
            onBlur={() => void brandingAutosave.flush()}
            error={fe.errors.brandName}
          />
          <div className="flex gap-4 items-end">
            <label className="block">
              <span className="block text-sm text-slate-600 mb-1">Brand color</span>
              <input
                type="color"
                className="h-10 w-20 rounded-sm border border-slate-300"
                value={color}
                onChange={(e) => {
                  const val = e.target.value;
                  brandingRef.current = { ...brandingRef.current, color: val };
                  setColor(val);
                  void brandingAutosave.saveNow();
                }}
              />
            </label>
            <div className="flex-1">
              <TextField
                label="Logo URL (optional)"
                id="muni-logoUrl"
                value={logoUrl}
                onChange={(e) => {
                  const val = e.target.value;
                  fe.clearField("logoUrl");
                  brandingRef.current = { ...brandingRef.current, logoUrl: val };
                  setLogoUrl(val);
                  brandingAutosave.schedule();
                }}
                onBlur={() => void brandingAutosave.flush()}
                error={fe.errors.logoUrl}
                placeholder="https://…"
              />
            </div>
          </div>
          <SaveStatus
            status={brandingAutosave.status}
            error={brandingAutosave.error}
            onRetry={() => void brandingAutosave.retry()}
          />
        </form>

        {/* Town on the map (the Census town this Authority is) */}
        <MunicipalityTown key={m.town?.geoid ?? "none"} m={m} onSaved={setM} />

        {/* Location */}
        <section aria-label="Harbor location" className="rounded-xl border bg-white p-5 space-y-3">
          <h2 className="font-semibold text-slate-700">Harbor location</h2>
          <p className="text-xs text-slate-400">Pan &amp; zoom so the pin sits over the harbor; this sets the map's starting view for this Authority.</p>
          <LocationPicker value={loc} onChange={handleLocationChange} height={300} />
          <div>
            <SaveStatus
              status={locAutosave.status}
              error={locAutosave.error}
              onRetry={() => void locAutosave.retry()}
            />
          </div>
        </section>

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
