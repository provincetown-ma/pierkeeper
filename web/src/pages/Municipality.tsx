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
import { formatMoment } from "../lib/format";

type Detail = components["schemas"]["MunicipalityDetail"];
type AuthoritySourcesResponse = components["schemas"]["AuthoritySourcesResponse"];
type AuthorityResearchState = components["schemas"]["AuthorityResearchState"];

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
  // research state & tracked sources drawer (#426)
  const [requestingResearch, setRequestingResearch] = useState(false);
  const [researchState, setResearchState] = useState<AuthorityResearchState | null>(null);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [sourcesLoading, setSourcesLoading] = useState(false);
  const [sourcesError, setSourcesError] = useState<string | null>(null);
  const [sourcesData, setSourcesData] = useState<AuthoritySourcesResponse | null>(null);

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

  const loadSources = useCallback(async () => {
    setSourcesLoading(true);
    setSourcesError(null);
    try {
      const res = await api.GET("/admin/authorities/{slug}/sources", {
        params: { path: { slug } },
      });
      if (!res.response.ok || !res.data) {
        setSourcesError(serverMessage(res.error) ?? "Could not load tracked sources.");
        return;
      }
      setSourcesData(res.data);
      setResearchState(res.data.state);
    } catch {
      setSourcesError("Could not load tracked sources.");
    } finally {
      setSourcesLoading(false);
    }
  }, [slug]);

  const prevSlugRef = useRef(slug);
  useEffect(() => {
    if (prevSlugRef.current !== slug) {
      prevSlugRef.current = slug;
      seededIdRef.current = null;
      savedBrandingRef.current = null;
      setM(null);
      setNotFound(false);
      setResearchState(null);
      setSourcesOpen(false);
      setSourcesData(null);
      setSourcesError(null);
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

  async function handleResearchAgain() {
    if (!m) return;
    setRequestingResearch(true);
    try {
      await apiCall(
        () =>
          api.POST("/admin/authorities/{slug}/research-again", {
            params: { path: { slug: m.slug } },
          }),
        {
          flash,
          success: "Authority queued for research.",
          onSuccess: (nextState) => {
            if (nextState) {
              setResearchState(nextState);
              setSourcesData((prev) => (prev ? { ...prev, state: nextState } : prev));
            }
            if (sourcesOpen) {
              void loadSources();
            }
          },
        },
      );
    } finally {
      setRequestingResearch(false);
    }
  }

  function handleToggleSources() {
    const next = !sourcesOpen;
    setSourcesOpen(next);
    if (next && !sourcesData && !sourcesLoading) {
      void loadSources();
    }
  }

  const myEmail = me?.email?.toLowerCase() ?? "";
  const iAmAdminHere = !!m && m.admins.some((a) => a.status === "active" && a.email.toLowerCase() === myEmail);
  const canAddMe = !!me?.isPlatformAdmin && myEmail !== "" && !iAmAdminHere;
  const activeState = sourcesData?.state ?? researchState;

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
      actions={
        me?.isPlatformAdmin ? (
          <Button
            type="button"
            variant="secondary"
            disabled={requestingResearch}
            onClick={() => void handleResearchAgain()}
          >
            {requestingResearch ? "Requesting…" : "Research again"}
          </Button>
        ) : undefined
      }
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

        {/* Tracked research sources (#426) */}
        {me?.isPlatformAdmin && (
          <section aria-label="Tracked sources" className="rounded-xl border bg-white p-5">
            <button
              type="button"
              aria-expanded={sourcesOpen}
              onClick={handleToggleSources}
              className="flex w-full items-center justify-between gap-3 text-left"
            >
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-slate-700">Tracked sources</span>
                {activeState?.sourceChangedAt && (
                  <span className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800">
                    Source changed
                  </span>
                )}
                {activeState?.researchRequestedAt && (
                  <span className="inline-flex items-center rounded-full bg-sky-100 px-2.5 py-0.5 text-xs font-medium text-sky-800">
                    Research again
                  </span>
                )}
              </span>
              <span className="text-sm text-slate-500">{sourcesOpen ? "Hide" : "Show"}</span>
            </button>

            {sourcesOpen && (
              <div className="mt-4 space-y-3">
                {activeState?.sourceChangeReason && (
                  <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                    {activeState.sourceChangeReason}
                  </p>
                )}
                {sourcesLoading && <p className="text-sm text-slate-500">Loading tracked sources…</p>}
                {!sourcesLoading && sourcesError && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                    <span>{sourcesError}</span>
                    <Button type="button" variant="secondary" size="sm" onClick={() => void loadSources()}>
                      Retry
                    </Button>
                  </div>
                )}
                {!sourcesLoading && !sourcesError && sourcesData && sourcesData.sources.length === 0 && (
                  <p className="text-sm text-slate-400">No tracked sources yet.</p>
                )}
                {!sourcesLoading && !sourcesError && sourcesData && sourcesData.sources.length > 0 && (
                  <div className="overflow-x-auto rounded-lg border border-slate-200">
                    <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
                      <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
                        <tr>
                          <th scope="col" className="px-3 py-2">Source URL</th>
                          <th scope="col" className="px-3 py-2">Format</th>
                          <th scope="col" className="px-3 py-2">Status</th>
                          <th scope="col" className="px-3 py-2">Error count</th>
                          <th scope="col" className="px-3 py-2">Last checked</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {sourcesData.sources.map((src) => {
                          const formatLabel = src.format === "pdf" ? "PDF" : src.format === "html" ? "HTML" : "—";
                          const statusOk = src.lastStatus !== undefined && src.lastStatus !== null && src.lastStatus >= 200 && src.lastStatus < 400;
                          const statusBadge =
                            src.lastStatus !== undefined && src.lastStatus !== null
                              ? String(src.lastStatus)
                              : src.lastError
                                ? "Error"
                                : "Pending";
                          return (
                            <tr key={src.url}>
                              <td className="px-3 py-2 align-top">
                                <a
                                  href={src.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="break-all text-sky-700 hover:underline"
                                >
                                  {src.url}
                                </a>
                                <div className="text-xs text-slate-500">
                                  {src.factCount} {src.factCount === 1 ? "fact" : "facts"}
                                </div>
                              </td>
                              <td className="px-3 py-2 align-top text-slate-700">{formatLabel}</td>
                              <td className="px-3 py-2 align-top">
                                <span
                                  className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${
                                    statusOk
                                      ? "bg-green-100 text-green-800"
                                      : src.lastError || (src.lastStatus ?? 0) >= 400
                                        ? "bg-red-100 text-red-700"
                                        : "bg-slate-100 text-slate-700"
                                  }`}
                                >
                                  {statusBadge}
                                </span>
                                {src.lastError && (
                                  <div className="mt-1 max-w-xs break-words text-xs text-red-700">{src.lastError}</div>
                                )}
                              </td>
                              <td className="px-3 py-2 align-top tabular-nums text-slate-700">{src.errorCount}</td>
                              <td className="px-3 py-2 align-top whitespace-nowrap text-slate-600">
                                {formatMoment(src.lastCheckedAt)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </section>
        )}
      </div>
    </PageShell>
  );
}
