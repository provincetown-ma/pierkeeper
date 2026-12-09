import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useAuth } from "../auth/AuthProvider";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverField, serverMessage } from "../lib/apiCall";
import { FieldError, fieldBorder, useFormErrors } from "../lib/formErrors";
import { centsToDollars, dollarsToCents, formatMoment, money } from "../lib/format";
import { useAutosave } from "../lib/useAutosave";
import { DEFAULT_LOCATION, LocationPicker, type LatLngZoom } from "../map/LocationPicker";
import { MunicipalityTown } from "../pages/MunicipalityTown";
import { ContextLink } from "../tenant/ContextLink";
import { contextHref } from "../tenant/context";
import { Button } from "../ui/Button";
import { FormShell } from "../ui/FormShell";
import { SaveStatus } from "../ui/SaveStatus";
import { TextField } from "../ui/TextField";
import { SaveButton } from "./FactEditor";
import { AuthorityLogoCard, type AuthorityLogoState } from "./AuthorityLogoCard";

type AuthorityHeader = components["schemas"]["AuthorityResearchHeader"];
type Detail = components["schemas"]["MunicipalityDetail"];
type AuthoritySourcesResponse = components["schemas"]["AuthoritySourcesResponse"];
type AuthorityResearchState = components["schemas"]["AuthorityResearchState"];
type ResearchSettings = components["schemas"]["ResearchSettings"];
type AuthorityAuditEntry = components["schemas"]["AuthorityAuditEntry"];
type AuthorityTier = components["schemas"]["AuthorityTier"];
type AuthorityFeatures = components["schemas"]["AuthorityFeatures"];

const TIER_OPTIONS: { value: AuthorityTier; label: string }[] = [
  { value: "free", label: "Free" },
  { value: "standard", label: "Standard" },
  { value: "custom", label: "Custom" },
];

const FEATURE_LABELS: { key: keyof AuthorityFeatures; label: string }[] = [
  { key: "chart", label: "Chart" },
  { key: "townSheet", label: "TownSheet" },
  { key: "messaging", label: "Messaging" },
  { key: "waitlists", label: "Waitlists" },
  { key: "permits", label: "Permits" },
];

const DEFAULT_ACTIVE_FEATURES: AuthorityFeatures = {
  chart: true,
  townSheet: true,
  messaging: true,
  waitlists: true,
  permits: true,
};

const MAX_TRANSACTION_FEE_CENTS = 2147483647;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function AuthorityBottomDrawer({
  slug,
  authority,
  municipality,
  logo,
  onMunicipalityChange,
  onLogoChange,
  sourcesOpen,
  sourcesLoading,
  sourcesError,
  sourcesData,
  activeState,
  onToggleSources,
  onRetrySources,
  settings,
  onSettingsUpdated,
  auditLog,
  onTownWebsiteUpdated,
}: {
  slug: string;
  authority: AuthorityHeader;
  municipality: Detail | null;
  logo?: AuthorityLogoState | null;
  onMunicipalityChange: (next: Detail) => void;
  onLogoChange: (next: AuthorityLogoState) => void;
  sourcesOpen: boolean;
  sourcesLoading: boolean;
  sourcesError: string | null;
  sourcesData: AuthoritySourcesResponse | null;
  activeState: AuthorityResearchState | null | undefined;
  onToggleSources: () => void;
  onRetrySources: () => void;
  settings: ResearchSettings;
  onSettingsUpdated: (next: ResearchSettings) => void;
  auditLog: AuthorityAuditEntry[];
  onTownWebsiteUpdated: (website: string | null) => void;
}) {
  const flash = useFlash();
  const fe = useFormErrors();
  const { me } = useAuth();

  // All 4 panels collapsed by default.
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [auditOpen, setAuditOpen] = useState(false);

  // Non-customer town website form.
  const [townWebsite, setTownWebsite] = useState(authority.website ?? "");
  const [savingTownWebsite, setSavingTownWebsite] = useState(false);
  const [townWebsiteSaved, setTownWebsiteSaved] = useState(false);

  useEffect(() => {
    setTownWebsite(authority.website ?? "");
    setTownWebsiteSaved(false);
  }, [authority.townGeoid, authority.website]);

  // Active customer branding / location / admins state (mirrors legacy Municipality.tsx).
  const mRef = useRef<Detail | null>(null);
  mRef.current = municipality;
  const [name, setName] = useState(municipality?.name ?? "");
  const [color, setColor] = useState(municipality?.primaryColor ?? "#0ea5e9");
  const brandingRef = useRef({ name: municipality?.name ?? "", color: municipality?.primaryColor ?? "#0ea5e9" });
  const savedBrandingRef = useRef<{ name: string; color: string } | null>(
    municipality
      ? { name: municipality.name, color: municipality.primaryColor }
      : null,
  );
  const [inviteEmail, setInviteEmail] = useState("");
  const [tier, setTier] = useState<AuthorityTier>(municipality?.tier ?? authority.tier ?? "free");
  const [feeDollars, setFeeDollars] = useState(
    centsToDollars(municipality?.transactionFeeCents ?? authority.transactionFeeCents ?? 100),
  );
  const [features, setFeatures] = useState<AuthorityFeatures>(
    municipality?.features ?? authority.features ?? DEFAULT_ACTIVE_FEATURES,
  );
  const [savingTier, setSavingTier] = useState(false);
  const [tierSaved, setTierSaved] = useState(false);
  const tierDirtyRef = useRef(false);
  const lastTierScopeRef = useRef(`${slug}|${municipality?.id ?? ""}`);

  const propTier: AuthorityTier = municipality?.tier ?? authority.tier ?? "free";
  const propFeeCents = municipality?.transactionFeeCents ?? authority.transactionFeeCents ?? 100;
  const propFeatures: AuthorityFeatures =
    municipality?.features ?? authority.features ?? DEFAULT_ACTIVE_FEATURES;
  const propTierKey = [
    propTier,
    propFeeCents,
    propFeatures.chart,
    propFeatures.townSheet,
    propFeatures.messaging,
    propFeatures.waitlists,
    propFeatures.permits,
  ].join("|");
  const lastTierPropKeyRef = useRef(propTierKey);

  useEffect(() => {
    const scopeKey = `${slug}|${municipality?.id ?? ""}`;
    const scopeChanged = lastTierScopeRef.current !== scopeKey;
    if (scopeChanged) {
      lastTierScopeRef.current = scopeKey;
      tierDirtyRef.current = false;
      setTierSaved(false);
    }
    if (scopeChanged || (!tierDirtyRef.current && lastTierPropKeyRef.current !== propTierKey)) {
      lastTierPropKeyRef.current = propTierKey;
      setTier(propTier);
      setFeeDollars(centsToDollars(propFeeCents));
      setFeatures(propFeatures);
    }
  }, [slug, municipality?.id, propTierKey, propTier, propFeeCents, propFeatures]);
  const [loc, setLoc] = useState<LatLngZoom>(municipality?.location ?? DEFAULT_LOCATION);
  const locRef = useRef<LatLngZoom>(municipality?.location ?? DEFAULT_LOCATION);
  const seededIdRef = useRef<string | null>(municipality?.id ?? null);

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
    const saved = savedBrandingRef.current;
    if (
      saved &&
      trimmedName === saved.name &&
      snap.color === saved.color
    ) {
      return { ok: true };
    }
    fe.clearField("brandName");
    try {
      const res = await api.PATCH("/admin/tenants/{id}", {
        params: { path: { id: current.id } },
        body: {
          name: trimmedName,
          primaryColor: snap.color,
        },
      });
      if (!res.response.ok || !res.data) {
        const msg = serverMessage(res.error) ?? "Could not save branding.";
        const field = serverField(res.error);
        if (field === "name" && msg) {
          fe.setFieldError("brandName", msg);
          return { ok: false, error: "Could not save branding." };
        }
        return { ok: false, error: msg };
      }
      const nextSaved = {
        name: res.data.name,
        color: res.data.primaryColor,
      };
      savedBrandingRef.current = nextSaved;
      onMunicipalityChange(res.data);
      if (
        brandingRef.current.name === snap.name &&
        brandingRef.current.color === snap.color
      ) {
        brandingRef.current = nextSaved;
        setName(nextSaved.name);
        setColor(nextSaved.color);
      }
      return { ok: true };
    } catch {
      return { ok: false, error: "Could not save branding." };
    }
  }, [fe, onMunicipalityChange]);

  const brandingAutosave = useAutosave({
    save: saveBranding,
    validate: validateBranding,
    enabled: !!municipality,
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
    enabled: !!municipality,
  });

  const { reset: resetBranding } = brandingAutosave;
  const { reset: resetLoc } = locAutosave;

  useEffect(() => {
    if (!municipality) {
      seededIdRef.current = null;
      savedBrandingRef.current = null;
      return;
    }
    if (seededIdRef.current !== municipality.id) {
      seededIdRef.current = municipality.id;
      const nextBranding = {
        name: municipality.name,
        color: municipality.primaryColor,
      };
      brandingRef.current = nextBranding;
      savedBrandingRef.current = nextBranding;
      setName(nextBranding.name);
      setColor(nextBranding.color);
      const nextLoc = municipality.location ?? DEFAULT_LOCATION;
      locRef.current = nextLoc;
      setLoc(nextLoc);
      resetBranding();
      resetLoc();
    }
  }, [municipality, resetBranding, resetLoc]);

  function handleLocationChange(next: LatLngZoom) {
    const prev = locRef.current;
    if (prev.centerLat === next.centerLat && prev.centerLng === next.centerLng && prev.zoom === next.zoom) {
      return;
    }
    locRef.current = next;
    setLoc(next);
    void locAutosave.saveNow();
  }

  async function grant(email: string, onDone?: () => void) {
    if (!municipality) return;
    await apiCall(() => api.POST("/admin/users", { body: { email, tenantSlug: municipality.slug } }), {
      flash,
      success: "Admin added.",
      errors: { 409: "That person is already an admin here." },
      onSuccess: async () => {
        onDone?.();
        const res = await api.GET("/admin/tenants/by-slug/{slug}", {
          params: { path: { slug: municipality.slug } },
        });
        if (res.response.ok && res.data) {
          onMunicipalityChange(res.data);
        }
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

  async function saveNonCustomerWebsite(e?: FormEvent) {
    e?.preventDefault();
    if (!authority.townGeoid) return;
    fe.clearField("townWebsite");
    setTownWebsiteSaved(false);
    setSavingTownWebsite(true);
    try {
      const res = await apiCall(
        () =>
          api.PUT("/admin/towns/{geoid}/website", {
            params: { path: { geoid: authority.townGeoid! } },
            body: { website: townWebsite.trim() },
          }),
        {
          flash,
          success: "Town website saved.",
          onSuccess: (updated) => {
            setTownWebsiteSaved(true);
            onTownWebsiteUpdated(updated?.website ?? null);
          },
          onError: (_status, err) => {
            if (serverField(err) === "website") {
              fe.setFieldError("townWebsite", serverMessage(err) ?? "Check the website.");
              return true;
            }
            return false;
          },
        },
      );
      void res;
    } finally {
      setSavingTownWebsite(false);
    }
  }

  async function saveTierAndFeatures(e?: FormEvent) {
    e?.preventDefault();
    if (!municipality) return;
    fe.clearField("tier");
    fe.clearField("transactionFeeCents");
    fe.clearField("features");
    setTierSaved(false);

    const parsedFee = dollarsToCents(feeDollars);
    if (feeDollars.trim() === "" || !Number.isFinite(parsedFee) || parsedFee < 0) {
      fe.setFieldError("transactionFeeCents", "Enter a non-negative dollar amount.");
      return;
    }
    if (parsedFee > MAX_TRANSACTION_FEE_CENTS) {
      fe.setFieldError("transactionFeeCents", "Enter a fee up to $21,474,836.47.");
      return;
    }

    setSavingTier(true);
    try {
      await apiCall(
        () =>
          api.PATCH("/admin/tenants/{id}", {
            params: { path: { id: municipality.id } },
            body: {
              tier,
              transactionFeeCents: parsedFee,
              features,
            },
          }),
        {
          flash,
          success: "Tier and features saved.",
          onSuccess: (updated) => {
            tierDirtyRef.current = false;
            setTierSaved(true);
            if (updated) {
              lastTierPropKeyRef.current = [
                updated.tier,
                updated.transactionFeeCents,
                updated.features.chart,
                updated.features.townSheet,
                updated.features.messaging,
                updated.features.waitlists,
                updated.features.permits,
              ].join("|");
              onMunicipalityChange(updated);
            }
          },
          onError: (_status, err) => {
            const field = serverField(err);
            const msg = serverMessage(err) ?? "Could not save tier settings.";
            if (field === "tier" || field === "transactionFeeCents" || field === "features") {
              fe.setFieldError(field, msg);
              return true;
            }
            return false;
          },
        },
      );
    } finally {
      setSavingTier(false);
    }
  }

  // Auto-approve settings state.
  const [autoEnabled, setAutoEnabled] = useState(settings.autoApproveEnabled);
  const [autoThreshold, setAutoThreshold] = useState(String(settings.autoApproveThreshold));
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsSaved, setSettingsSaved] = useState(false);

  useEffect(() => {
    setAutoEnabled(settings.autoApproveEnabled);
    setAutoThreshold(String(settings.autoApproveThreshold));
  }, [settings.autoApproveEnabled, settings.autoApproveThreshold]);

  async function saveSettings(e?: FormEvent) {
    e?.preventDefault();
    fe.clearField("autoApproveThreshold");
    setSettingsSaved(false);
    const num = Number(autoThreshold);
    if (autoThreshold.trim() === "" || Number.isNaN(num) || num < 0 || num > 1) {
      fe.setFieldError("autoApproveThreshold", "Confidence threshold must be between 0 and 1.");
      return;
    }
    setSavingSettings(true);
    try {
      await apiCall(
        () =>
          api.PUT("/admin/research/settings", {
            body: {
              autoApproveEnabled: autoEnabled,
              autoApproveThreshold: num,
            },
          }),
        {
          flash,
          success: "Auto-approve settings saved.",
          onSuccess: (next) => {
            if (next) onSettingsUpdated(next);
            setSettingsSaved(true);
          },
          onError: (_status, err) => {
            if (serverField(err) === "autoApproveThreshold") {
              fe.setFieldError("autoApproveThreshold", serverMessage(err) ?? "Check the threshold.");
              return true;
            }
            return false;
          },
        },
      );
    } finally {
      setSavingSettings(false);
    }
  }

  const myEmail = me?.email?.toLowerCase() ?? "";
  const iAmAdminHere =
    !!municipality &&
    municipality.admins.some((a) => a.status === "active" && a.email.toLowerCase() === myEmail);
  const canAddMe = !!me?.isPlatformAdmin && myEmail !== "" && !iAmAdminHere;

  return (
    <div className="mt-6 space-y-3" aria-label="Authority tools drawer">
      {/* 1. Authority details */}
      <section aria-label="Authority details" className="rounded-xl border bg-white p-5">
        <button
          type="button"
          aria-expanded={detailsOpen}
          onClick={() => setDetailsOpen((v) => !v)}
          className="flex w-full items-center justify-between gap-3 text-left"
        >
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-slate-700">Authority details</span>
            {logo?.proposed && (
              <span className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800">
                Pending logo
              </span>
            )}
          </span>
          <span className="text-sm text-slate-500">{detailsOpen ? "Hide" : "Show"}</span>
        </button>

        {detailsOpen && (
          <div className="mt-4 space-y-6">
            {municipality ? (
              <>
                <form
                  aria-label="Branding"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void brandingAutosave.flush();
                  }}
                  className="space-y-4 rounded-xl border bg-white p-5"
                >
                  <h3 className="font-semibold text-slate-700">Branding</h3>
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
                  <div className="flex items-end gap-4">
                    <label className="block">
                      <span className="mb-1 block text-sm text-slate-600">Brand color</span>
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
                  </div>
                  <SaveStatus
                    status={brandingAutosave.status}
                    error={brandingAutosave.error}
                    onRetry={() => void brandingAutosave.retry()}
                  />
                </form>

                <AuthorityLogoCard
                  slug={slug}
                  authorityName={authority.name}
                  townGeoid={authority.townGeoid}
                  logoState={logo}
                  legacyLogoUrl={municipality.logoUrl}
                  onLogoChange={onLogoChange}
                />

                <MunicipalityTown
                  key={municipality.town?.geoid ?? "none"}
                  m={municipality}
                  onSaved={onMunicipalityChange}
                />

                <FormShell
                  onSubmit={saveTierAndFeatures}
                  className="space-y-4 rounded-xl border bg-white p-5"
                >
                  <div>
                    <h3 className="font-semibold text-slate-700">Tier and features</h3>
                    <p className="text-xs text-slate-500">
                      Set the Authority tier, per-transaction fee, and enabled features.
                    </p>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor={`authority-tier-${slug}`}
                        className="block text-sm font-medium text-slate-700"
                      >
                        Tier
                      </label>
                      <select
                        id={`authority-tier-${slug}`}
                        value={tier}
                        onChange={(e) => {
                          fe.clearField("tier");
                          tierDirtyRef.current = true;
                          setTierSaved(false);
                          setTier(e.target.value as AuthorityTier);
                        }}
                        className={`mt-1 w-full rounded-md border px-3 py-2 text-sm bg-white ${fieldBorder(fe.errors.tier)}`}
                      >
                        {TIER_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <FieldError msg={fe.errors.tier} />
                    </div>
                    <TextField
                      label="Per-transaction fee ($)"
                      id={`authority-tx-fee-${slug}`}
                      inputMode="decimal"
                      value={feeDollars}
                      placeholder="1.00"
                      onChange={(e) => {
                        fe.clearField("transactionFeeCents");
                        tierDirtyRef.current = true;
                        setTierSaved(false);
                        setFeeDollars(e.target.value);
                      }}
                      error={fe.errors.transactionFeeCents}
                    />
                  </div>
                  <fieldset className="space-y-2">
                    <legend className="text-sm font-medium text-slate-700">
                      Enabled features
                    </legend>
                    <div className="flex flex-wrap gap-x-5 gap-y-2">
                      {FEATURE_LABELS.map(({ key, label }) => (
                        <label
                          key={key}
                          className="inline-flex items-center gap-2 text-sm text-slate-700"
                        >
                          <input
                            type="checkbox"
                            checked={Boolean(features[key])}
                            onChange={(e) => {
                              fe.clearField("features");
                              tierDirtyRef.current = true;
                              setTierSaved(false);
                              setFeatures((cur) => ({
                                ...cur,
                                [key]: e.target.checked,
                              }));
                            }}
                            className="h-4 w-4 rounded border-slate-300"
                          />
                          <span>{label}</span>
                        </label>
                      ))}
                    </div>
                    <FieldError msg={fe.errors.features} />
                  </fieldset>
                  <div className="flex items-center gap-3">
                    <SaveButton busy={savingTier} label="Save tier and features" />
                    {tierSaved && <span className="text-xs text-emerald-700">Saved ✓</span>}
                  </div>
                </FormShell>

                <section aria-label="Harbor location" className="space-y-3 rounded-xl border bg-white p-5">
                  <h3 className="font-semibold text-slate-700">Harbor location</h3>
                  <p className="text-xs text-slate-400">
                    Pan &amp; zoom so the pin sits over the harbor; this sets the map&apos;s starting view for this Authority.
                  </p>
                  <LocationPicker value={loc} onChange={handleLocationChange} height={300} />
                  <div>
                    <SaveStatus
                      status={locAutosave.status}
                      error={locAutosave.error}
                      onRetry={() => void locAutosave.retry()}
                    />
                  </div>
                </section>

                <div className="space-y-4 rounded-xl border bg-white p-5">
                  <h3 className="font-semibold text-slate-700">Admins</h3>
                  <ul className="divide-y rounded-lg border">
                    {municipality.admins.map((a) => {
                      const label = a.email || a.displayName || a.id;
                      const href =
                        municipality.slug && a.id
                          ? contextHref(municipality.slug, `/console/users/${a.id}`)
                          : null;
                      return (
                        <li
                          key={a.id}
                          className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2"
                        >
                          {href ? (
                            <ContextLink
                              href={href}
                              className="min-w-0 max-w-full break-all text-sky-700 hover:underline"
                            >
                              {label}
                            </ContextLink>
                          ) : (
                            <span className="min-w-0 max-w-full break-all text-slate-800">{label}</span>
                          )}
                          <span className="shrink-0 text-xs text-slate-400">
                            {a.status}
                            {a.emailVerified ? " · verified" : " · unverified"}
                          </span>
                        </li>
                      );
                    })}
                    {municipality.admins.length === 0 && (
                      <li className="px-3 py-2 text-sm text-slate-400">No admins yet.</li>
                    )}
                  </ul>
                  {canAddMe && (
                    <div className="flex items-center gap-3">
                      <Button type="button" onClick={() => void grant(me!.email)}>
                        Add me as admin
                      </Button>
                      <span className="text-xs text-slate-500">
                        The grant is written to the platform audit log.
                      </span>
                    </div>
                  )}
                  <form onSubmit={invite} className="flex items-start gap-2">
                    <div className="flex-1">
                      <TextField
                        label="Give admin access (email)"
                        id="muni-inviteEmail"
                        type="email"
                        value={inviteEmail}
                        onChange={(e) => {
                          fe.clearField("inviteEmail");
                          setInviteEmail(e.target.value);
                        }}
                        error={fe.errors.inviteEmail}
                      />
                    </div>
                    <Button type="submit" className="mt-7">
                      Give access
                    </Button>
                  </form>
                </div>
              </>
            ) : authority.townGeoid ? (
              <div className="space-y-6">
                <FormShell onSubmit={saveNonCustomerWebsite} className="max-w-xl space-y-3">
                  <TextField
                    label="Town website"
                    id={`town-website-${slug}`}
                    inputMode="url"
                    maxLength={300}
                    value={townWebsite}
                    placeholder="https://www.wellfleet-ma.gov"
                    onChange={(e) => {
                      fe.clearField("townWebsite");
                      setTownWebsiteSaved(false);
                      setTownWebsite(e.target.value);
                    }}
                    error={fe.errors.townWebsite}
                  />
                  <div className="flex items-center gap-3">
                    <SaveButton busy={savingTownWebsite} label="Save website" />
                    {townWebsiteSaved && <span className="text-xs text-emerald-700">Saved ✓</span>}
                  </div>
                </FormShell>
                <AuthorityLogoCard
                  slug={slug}
                  authorityName={authority.name}
                  townGeoid={authority.townGeoid}
                  logoState={logo}
                  onLogoChange={onLogoChange}
                />
                <div className="space-y-1.5 rounded-xl border bg-white p-5">
                  <h3 className="font-semibold text-slate-700">Tier and features</h3>
                  <p className="text-sm text-slate-700">
                    {`Free tier · ${money(authority.transactionFeeCents ?? 100)} per transaction`}
                  </p>
                  <p className="text-xs text-slate-500">
                    Chart and TownSheet are active. Activate this Authority to enable permits and customize tier, fee, and features.
                  </p>
                </div>
              </div>
            ) : (
              <p className="text-sm text-slate-500">No town is linked to this Authority.</p>
            )}
          </div>
        )}
      </section>

      {/* 2. Tracked research sources (#426) */}
      {me?.isPlatformAdmin && (
        <section aria-label="Tracked sources" className="rounded-xl border bg-white p-5">
          <button
            type="button"
            aria-expanded={sourcesOpen}
            onClick={onToggleSources}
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
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  {activeState.sourceChangeReason}
                </p>
              )}
              {sourcesLoading && <p className="text-sm text-slate-500">Loading tracked sources…</p>}
              {!sourcesLoading && sourcesError && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                  <span>{sourcesError}</span>
                  <Button type="button" variant="secondary" size="sm" onClick={onRetrySources}>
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
                        const statusOk =
                          src.lastStatus !== undefined &&
                          src.lastStatus !== null &&
                          src.lastStatus >= 200 &&
                          src.lastStatus < 400;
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
                                <div className="mt-1 max-w-xs break-words text-xs text-red-700">
                                  {src.lastError}
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-2 align-top tabular-nums text-slate-700">
                              {src.errorCount}
                            </td>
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

      {/* 3. Auto-approve settings */}
      <section aria-label="Auto-approve settings" className="rounded-xl border bg-white p-5">
        <button
          type="button"
          aria-expanded={settingsOpen}
          onClick={() => setSettingsOpen((v) => !v)}
          className="flex w-full items-center justify-between gap-3 text-left"
        >
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-slate-700">Auto-approve settings</span>
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
              {settings.autoApproveEnabled
                ? `On · ${settings.autoApproveThreshold.toFixed(2)}`
                : "Off"}
            </span>
          </span>
          <span className="text-sm text-slate-500">{settingsOpen ? "Hide" : "Show"}</span>
        </button>

        {settingsOpen && (
          <FormShell onSubmit={saveSettings} className="mt-4 max-w-md space-y-3">
            <p className="text-xs text-slate-500">
              Platform-wide rule. When on, incoming facts on approved fields from official or state sources at or above the confidence threshold publish automatically.
            </p>
            <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
              <input
                type="checkbox"
                checked={autoEnabled}
                onChange={(e) => {
                  setSettingsSaved(false);
                  setAutoEnabled(e.target.checked);
                }}
              />
              <span>Automatically approve qualifying facts</span>
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">
                Confidence threshold (0 to 1)
              </span>
              <input
                type="number"
                step="0.01"
                min="0"
                max="1"
                aria-label="Confidence threshold"
                value={autoThreshold}
                onChange={(e) => {
                  fe.clearField("autoApproveThreshold");
                  setSettingsSaved(false);
                  setAutoThreshold(e.target.value);
                }}
                className={`w-36 rounded-lg border bg-white px-2.5 py-1.5 text-sm ${fieldBorder(fe.errors.autoApproveThreshold)}`}
              />
              <FieldError msg={fe.errors.autoApproveThreshold} />
            </label>
            <div className="flex items-center gap-3">
              <SaveButton busy={savingSettings} label="Save settings" />
              {settingsSaved && <span className="text-xs text-emerald-700">Saved ✓</span>}
            </div>
          </FormShell>
        )}
      </section>

      {/* 4. Audit log */}
      <section aria-label="Audit log" className="rounded-xl border bg-white p-5">
        <button
          type="button"
          aria-expanded={auditOpen}
          onClick={() => setAuditOpen((v) => !v)}
          className="flex w-full items-center justify-between gap-3 text-left"
        >
          <span className="flex items-center gap-2">
            <span className="font-semibold text-slate-700">Audit log</span>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600 tabular-nums">
              {auditLog.length}
            </span>
          </span>
          <span className="text-sm text-slate-500">{auditOpen ? "Hide" : "Show"}</span>
        </button>

        {auditOpen && (
          <div className="mt-4">
            {auditLog.length === 0 ? (
              <p className="text-sm text-slate-400">No audit entries yet.</p>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                  <thead className="bg-slate-50 font-semibold uppercase tracking-wide text-slate-500">
                    <tr>
                      <th scope="col" className="px-3 py-2">Time</th>
                      <th scope="col" className="px-3 py-2">Action</th>
                      <th scope="col" className="px-3 py-2">Actor</th>
                      <th scope="col" className="px-3 py-2">Detail</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {auditLog.map((entry) => (
                      <tr key={entry.id}>
                        <td className="px-3 py-2 whitespace-nowrap text-slate-600">
                          {formatMoment(entry.createdAt)}
                        </td>
                        <td className="px-3 py-2 font-mono text-slate-800">{entry.action}</td>
                        <td className="px-3 py-2 text-slate-700">{entry.actorEmail}</td>
                        <td className="px-3 py-2 font-mono text-slate-500">
                          {JSON.stringify(entry.detail)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
