import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { useAuth } from "../auth/AuthProvider";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { money } from "../lib/format";
import { useFormErrors, fieldBorder, FieldError } from "../lib/formErrors";
import { PageShell } from "../ui/PageShell";
import { Button } from "../ui/Button";
import { DynamicField, type FieldKind, type DynField } from "../ui/DynamicField";
import { requiredAtSubmit } from "../lib/fieldRequirement";
import { useProfileCapture, ProfileCapture } from "./ProfileCapture";
import { VesselPicker } from "../account/VesselPicker";

type PermitType = components["schemas"]["ApplyPermitType"];

// Apply uses its own "per season"-style display phrasing — a display choice distinct
// from format.periodLabel's title-case ("Seasonal"). Keep it.
const PERIOD_LABELS: Record<string, string> = {
  one_time: "one-time",
  daily: "per day",
  weekly: "per week",
  monthly: "per month",
  seasonal: "per season",
  annual: "per year",
};
const periodLabel = (p: string) => PERIOD_LABELS[p] ?? p;

export default function Apply() {
  const brand = useBrand();
  const navigate = useNavigate();
  const { me, loading: authLoading } = useAuth();
  const { slug } = useParams();

  const [types, setTypes] = useState<PermitType[]>([]);
  const [loading, setLoading] = useState(true);
  const [openId, setOpenId] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);

  // Title reflects the deep-linked type's name when one is open, else the generic page.
  const openType = types.find((t) => t.id === openId);
  usePageTitle(slug && openType ? openType.name : "Apply for a permit");

  // Deep link: /apply/:slug fetches just that type and opens it (mooring → map handoff).
  useEffect(() => {
    if (slug) {
      setLoading(true);
      setNotFound(false);
      void api
        .GET("/apply/permit-types/by-slug/{slug}", { params: { path: { slug } } })
        .then(({ data, response }) => {
          if (response.status === 200 && data) {
            if (data.spatialMode === "mooring") {
              navigate("/", { state: { apply: true }, replace: true });
              return;
            }
            setTypes([data]);
            setOpenId(data.id);
          } else {
            setNotFound(true);
          }
          setLoading(false);
        });
      return;
    }
    // All-types list (base /apply). Reset the deep-link not-found state so navigating
    // back from a bad /apply/:slug shows the list instead of staying on the error.
    setLoading(true);
    setNotFound(false);
    void api.GET("/apply/permit-types").then(({ data }) => {
      setTypes(data ?? []);
      setLoading(false);
    });
  }, [slug, navigate]);

  return (
    <PageShell
      title="Apply for a permit"
      subtitle="Choose what you'd like to apply for. The harbormaster reviews every application and will email you as it progresses."
      backLink={{ to: slug ? "/apply" : "/", label: slug ? "All permit types" : "Back to map" }}
    >
      {loading ? (
        <p className="text-slate-400 text-sm">Loading…</p>
      ) : notFound ? (
        // Carve-out: terminal not-found body stays inline.
        <p className="text-slate-400 text-sm">
          That permit type isn't available.{" "}
          <Link to="/apply" className="underline" style={{ color: brand }}>See all permit types</Link>.
        </p>
      ) : types.length === 0 ? (
        <p className="text-slate-400 text-sm">This municipality has no permit types available yet.</p>
      ) : (
        <ul className="space-y-4">
          {types.map((t) => (
            <li key={t.id} className="rounded-xl border bg-white">
              <div className="flex items-start justify-between gap-4 p-5">
                <div>
                  <div className="font-semibold text-slate-800">
                    <Link to={`/apply/${t.slug}`} className="hover:underline">{t.name}</Link>{" "}
                    <span className="font-normal text-slate-500">
                      {/* On a per-foot type priceCents is the RATE. The card cannot know the
                          boat yet, so say "per foot" rather than present a rate as the price. */}
                      · {money(t.priceCents)}
                      {t.pricingMode === "per_foot" ? " per foot" : ""} {periodLabel(t.billingPeriod)}
                      {t.pricingMode === "per_foot" && (t.minimumChargeCents ?? 0) > 0
                        ? ` (minimum ${money(t.minimumChargeCents as number)})`
                        : ""}
                    </span>
                  </div>
                  {t.description && <p className="text-sm text-slate-500 mt-1">{t.description}</p>}
                  {t.state === "open" && typeof t.available === "number" && (
                    <p className="text-xs text-slate-400 mt-1">{t.available} available</p>
                  )}
                  {t.state === "waitlist" && (
                    <p className="text-xs text-amber-700 mt-1">
                      Full — you can join the waitlist and we'll notify you when a spot opens.
                    </p>
                  )}
                </div>
                {t.state === "closed" ? (
                  <span className="shrink-0 rounded-lg px-4 py-2 text-sm font-medium bg-slate-100 text-slate-400">
                    Sold out
                  </span>
                ) : (
                  <button
                    onClick={() =>
                      t.spatialMode === "mooring"
                        ? navigate("/", { state: { apply: true } })
                        : setOpenId(openId === t.id ? null : t.id)
                    }
                    className="shrink-0 rounded-lg px-4 py-2 text-white text-sm font-medium"
                    style={{ background: brand }}
                  >
                    {t.spatialMode === "mooring"
                      ? "Apply on map"
                      : openId === t.id
                        ? "Close"
                        : t.state === "waitlist"
                          ? "Join the waitlist"
                          : "Apply"}
                  </button>
                )}
              </div>
              {openId === t.id && t.state !== "closed" && t.spatialMode !== "mooring" && (
                <ApplyForm
                  type={t}
                  brand={brand}
                  loggedIn={!!me}
                  authReady={!authLoading}
                  waitlist={t.state === "waitlist"}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </PageShell>
  );
}

function ApplyForm({
  type,
  brand,
  loggedIn,
  authReady,
  waitlist,
}: {
  type: PermitType;
  brand: string;
  loggedIn: boolean;
  authReady: boolean;
  waitlist: boolean;
}) {
  const flash = useFlash();
  const fe = useFormErrors();
  const cap = useProfileCapture(loggedIn, authReady);
  const [values, setValues] = useState<Record<string, string | boolean>>({});
  const [spotId, setSpotId] = useState("");
  const [vesselId, setVesselId] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const set = (id: string, v: string | boolean) => setValues((s) => ({ ...s, [id]: v }));

  // Fields without an id can't be answered (they're keyed by id on submit); skip them.
  // HM-assigned fields are filled by the harbormaster at grant, NOT the applicant — they're
  // excluded from inputs/validation/submit and shown read-only below so the applicant sees them.
  const fields = useMemo(() => type.fields.filter((f) => f.id && !f.hmAssigned), [type.fields]);
  const hmFields = useMemo(() => type.fields.filter((f) => f.id && f.hmAssigned), [type.fields]);

  // A requires_vessel type needs a boat named before it can be judged, and for per-foot
  // pricing the boat's length IS the price.
  const needsVessel = !!type.requiresVessel;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    fe.clearAll();

    // Compute per-field errors into a local object (React state is async — we can't
    // read fe.errors right after setting it). We mirror these into fe at the end.
    const errs: Record<string, string> = {};
    for (const f of fields) {
      // Document presence is enforced server-side (the value is a doc-id reference, not text).
      if (requiredAtSubmit(f.requirement) && f.type !== "boolean" && f.type !== "document") {
        const v = values[f.id!];
        if (typeof v !== "string" || v.trim() === "") errs[`field.${f.id}`] = "This field is required.";
      }
    }
    if (type.spatialMode === "spots" && spotId === "") errs.spot = "Choose a spot.";
    if (needsVessel && !vesselId) errs.vessel = "Choose a boat, or add one.";
    if (!loggedIn && email.trim() === "") errs.email = "Email is required.";

    // Required profile fields (still-missing only). These write directly into `fe`.
    const profileFirst = cap.validate(fe);

    if (Object.keys(errs).length > 0 || profileFirst) {
      for (const [k, v] of Object.entries(errs)) fe.setFieldError(k, v);
      flash.error("Please fix the highlighted fields.");
      // Scroll/focus the first errored input, in form order.
      const order = [
        ...fields.map((f) => `field.${f.id}`),
        ...cap.asked.map((f) => `field.${f.key}`),
        "spot",
        "email",
      ];
      const firstKey = order.find((k) => k in errs) ?? profileFirst ?? undefined;
      if (firstKey) {
        // Profile-capture inputs use the `apply-profile-<key>` id; permit/spot/email
        // use `apply-<errKey>`. Resolve whichever exists.
        const profKey = profileFirst && firstKey === profileFirst
          ? `apply-profile-${profileFirst.replace(/^field\./, "")}`
          : null;
        const el =
          (profKey && document.getElementById(profKey)) ||
          document.getElementById(`apply-${firstKey.replace(/\./g, "-")}`);
        el?.scrollIntoView({ block: "center" });
        el?.focus();
      }
      return;
    }

    setBusy(true);

    const fieldValues: Record<string, unknown> = {};
    for (const f of fields) {
      const v = values[f.id!];
      if (f.type === "boolean") fieldValues[f.id!] = !!v;
      else if (v !== undefined && v !== "") fieldValues[f.id!] = f.type === "number" ? Number(v) : v;
    }

    const body: components["schemas"]["ApplyRequest"] = { permitTypeId: type.id, fieldValues };
    if (type.spatialMode === "spots") body.permitSpotId = spotId;
    // The server re-reads the vessel holder-scoped and snapshots its name/type/length
    // onto the application — we send only the id, never a client-supplied length.
    if (needsVessel && vesselId) body.vesselId = vesselId;
    if (!loggedIn) body.applicant = { email: email.trim() };
    const profile = cap.payload();
    if (Object.keys(profile).length > 0) body.profile = profile;

    await apiCall(() => api.POST("/applications", { body }), {
      flash,
      errors: {
        409: "That spot is no longer available. Please pick another.",
        400: "Please check the required fields and try again.",
      },
      onSuccess: () => setDone(true),
    });
    setBusy(false);
  }

  if (done) {
    // Carve-out: success body stays inline.
    return (
      <div className="border-t px-5 py-4 text-sm text-green-700">
        {waitlist
          ? "You're on the waitlist — we'll email you when a spot opens up."
          : "Application submitted — we'll email you as it's reviewed."}
        {!loggedIn && " Check your inbox for a confirmation link to claim your account."}
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="border-t px-5 py-4 space-y-3 text-sm">
      {fields.map((f) => (
        <DynamicField
          key={f.id}
          field={{
            key: f.id!,
            label: f.label,
            type: f.type as FieldKind,
            required: requiredAtSubmit(f.requirement),
            options: f.options,
            config: f.config as DynField["config"],
          }}
          value={values[f.id!]}
          onChange={(v) => {
            if (f.type !== "boolean") fe.clearField(`field.${f.id}`);
            set(f.id!, v as string | boolean);
          }}
          error={fe.errors[`field.${f.id}`]}
          idPrefix="apply-field"
        />
      ))}

      {hmFields.map((f) => (
        <p key={f.id} className="text-xs text-slate-500">
          {f.label}: assigned by the harbormaster
        </p>
      ))}

      <ProfileCapture cap={cap} fe={fe} />

      {needsVessel && loggedIn && (
        <div className="mb-4">
          <VesselPicker
            value={vesselId}
            onChange={(id: string | null) => { fe.clearField("vessel"); setVesselId(id); }}
            required
          />
          <FieldError msg={fe.errors.vessel} />
        </div>
      )}
      {needsVessel && !loggedIn && (
        <p className="mb-4 rounded-lg bg-amber-50 border border-amber-200 p-3 text-sm text-amber-900">
          This permit is for a specific boat. Sign in or create an account so your boat is
          saved to your profile and reusable next season.
        </p>
      )}

      {type.spatialMode === "spots" && (
        <label className="block">
          <span className="block text-slate-600 mb-1">
            Spot<span className="text-red-500"> *</span>
          </span>
          <select
            id="apply-spot"
            className={`w-full rounded-lg border px-3 py-2 ${fieldBorder(fe.errors.spot)}`}
            value={spotId}
            onChange={(e) => { fe.clearField("spot"); setSpotId(e.target.value); }}
          >
            <option value="">Select a spot…</option>
            {type.spots.map((s) => (
              <option key={s.id} value={s.id}>{s.label}</option>
            ))}
          </select>
          <FieldError msg={fe.errors.spot} />
          {type.spots.length === 0 && (
            <p className="text-xs text-amber-700 mt-1">No spots are currently available for this permit.</p>
          )}
        </label>
      )}

      {type.spatialMode === "area" && (
        <p className="text-xs text-slate-500">
          This permit covers a designated area set by the harbormaster — no location pick needed.
        </p>
      )}

      {!loggedIn && (
        <label className="block">
          <span className="block text-slate-600 mb-1">
            Email<span className="text-red-500"> *</span>
          </span>
          <input
            id="apply-email"
            className={`w-full rounded-lg border px-3 py-2 ${fieldBorder(fe.errors.email)}`}
            type="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => { fe.clearField("email"); setEmail(e.target.value); }}
          />
          <FieldError msg={fe.errors.email} />
          <span className="block text-xs text-slate-400 mt-1">
            We'll email you a link to confirm and track your application.
          </span>
        </label>
      )}

      <Button type="submit" disabled={busy} style={{ background: brand }}>
        {busy ? "Submitting…" : waitlist ? "Join the waitlist" : "Submit application"}
      </Button>
    </form>
  );
}
