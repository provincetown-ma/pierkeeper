import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useAuth } from "../auth/AuthProvider";
import { useFlash } from "../flash/FlashProvider";
import { useFormErrors } from "../lib/formErrors";
import { geo, type Point } from "../lib/geojson";
import { depthUnitOf, formatDepth } from "../lib/depthUnits";
import { useProfileCapture, ProfileCapture } from "../pages/ProfileCapture";
import type { MapPick } from "./MapView";

type Vessel = components["schemas"]["Vessel"];

// ApplyPanel turns a map pick into a submitted application. Point picks are previewed
// against the server validator (a point is placeable iff inside a mooring field); the
// server is the source of truth on submit. A logged-in boater picks one of their vessels
// (which sizes the swing circle, server-side); an anonymous one types vessel details.
export function ApplyPanel({
  pick,
  brand,
  onClose,
  onVesselChange,
  depthUnit: depthUnitSetting,
}: {
  pick: MapPick & { valid?: boolean; reasons?: string[]; minDepthM?: number };
  brand: string;
  onClose: () => void;
  // Reports the picked vessel (id + LOA) up to Harbor.tsx, which sizes the live swing
  // circle and re-validates with the vesselId. For anonymous applicants the id is null
  // and the LOA is read off the typed length.
  onVesselChange?: (vesselId: string | null, loaFt: number | null) => void;
  // The municipality's depth display unit (from /map settings; feet by default).
  depthUnit?: string;
}) {
  const { me, loading } = useAuth();
  const navigate = useNavigate();
  const flash = useFlash();
  const depthUnit = depthUnitOf(depthUnitSetting);
  const fe = useFormErrors();
  // Wait until auth resolves so the schema is fetched from the right endpoint
  // (logged-in /me/profile vs anonymous /profile-fields), not the loading-window guess.
  const cap = useProfileCapture(!!me, !loading);
  const [email, setEmail] = useState("");
  const [vesselName, setVesselName] = useState("");
  const [vesselType, setVesselType] = useState("");
  const [loaFt, setLoaFt] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  // Logged-in vessel picker.
  const [vessels, setVessels] = useState<Vessel[]>([]);
  const [vesselId, setVesselId] = useState<string>("");

  useEffect(() => {
    if (!me) return;
    let cancelled = false;
    void api.GET("/vessels/mine").then(({ data }) => {
      if (!cancelled) setVessels((data as Vessel[]) ?? []);
    });
    return () => {
      cancelled = true;
    };
  }, [me]);

  const blocked = pick.kind === "point" && pick.valid === false;

  // Friendly copy for the server's placement-failure reason codes.
  const reasonText = (r: string): string =>
    ({
      outside_mooring_field: "Pick a spot inside a mooring field",
      in_restricted_area: "That spot is in a restricted area",
      too_close_to_mooring: "That spot is too close to an existing mooring",
      too_shallow: "Too shallow for your boat's draft",
    }[r] ?? r);

  async function submit(e: FormEvent) {
    e.preventDefault();

    // Required applicant-profile fields (still-missing only) must be filled.
    fe.clearAll();
    if (cap.validate(fe)) {
      flash.error("Please fill in the highlighted profile fields.");
      return;
    }

    setBusy(true);
    // The backend application kinds are "point" and "claim_existing"; a "mooring" pick
    // means claiming a placed mooring, which the server expects as "claim_existing".
    const body: components["schemas"]["ApplyRequest"] = {
      kind: pick.kind === "mooring" ? "claim_existing" : pick.kind,
      note: note || undefined,
    };
    if (pick.kind === "mooring") body.mooringId = pick.mooringId;
    if (pick.kind === "point") {
      const point: Point = { type: "Point", coordinates: [pick.lng, pick.lat] };
      body.point = geo(point);
    }
    const profile = cap.payload();
    if (Object.keys(profile).length > 0) body.profile = profile;
    if (me && vesselId) {
      // A picked vessel sizes the swing circle + links the vessel; the server snapshots
      // its name/type/LOA, so the free-text vessel object is omitted.
      body.vesselId = vesselId;
    } else {
      body.vessel = { name: vesselName, type: vesselType, loaFt: Number(loaFt) };
    }
    if (!me) body.applicant = { email };

    const { data, response } = await api.POST("/applications", { body });
    setBusy(false);
    if (response.status === 200) {
      // Logged-in boaters land on their application page to verify info, see cost, and finish any
      // outstanding requirements. Anonymous applicants have no session yet → keep the email flow.
      if (me && data?.id) navigate(`/permits/${data.id}`);
      else setDone(true);
    } else if (response.status === 409) flash.error("That mooring is no longer available.");
    else if (response.status === 422) flash.error("That spot isn't allowed. Try another location.");
    else flash.error("Could not submit your application.");
  }

  return (
    <div className="absolute top-4 right-4 z-20 w-80 max-w-[85vw] rounded-2xl bg-white shadow-xl p-5 text-sm">
      <div className="flex justify-between items-start">
        <h2 className="text-lg font-bold" style={{ color: brand }}>Apply for a mooring</h2>
        <button onClick={onClose} className="text-slate-400 hover:text-slate-600">✕</button>
      </div>

      {done ? (
        <div className="mt-3 text-green-700">
          Application submitted{!me && " — check your email to track it"}. We'll review it shortly.
        </div>
      ) : (
        <form onSubmit={submit} className="mt-3 space-y-3">
          <p className="text-slate-600">
            {pick.kind === "mooring" && "Claim this existing mooring."}
            {pick.kind === "point" && "Apply for a new mooring here."}
          </p>
          {blocked && (
            <div className="rounded bg-red-50 text-red-700 px-2 py-1">
              {pick.reasons?.length ? pick.reasons.map(reasonText).join(". ") : "This location isn't allowed"}.
            </div>
          )}
          {pick.kind === "point" && pick.minDepthM != null && (
            <div className="text-xs text-slate-500">
              Shallowest in your swing: {formatDepth(pick.minDepthM, depthUnit)} at low tide
            </div>
          )}
          {pick.kind === "mooring" && pick.status !== "available" && (
            <div className="rounded bg-red-50 text-red-700 px-2 py-1">This mooring isn't available.</div>
          )}
          {!me ? (
            // Email is identity; the applicant's name comes from the required full_name profile field
            // (rendered by ProfileCapture below) — no separate name input.
            <input className="w-full border rounded px-2 py-1" type="email" required placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
          ) : (
            <p className="text-slate-500">Applying as <span className="font-medium">{me.email}</span></p>
          )}
          <ProfileCapture cap={cap} fe={fe} idPrefix="apply-profile" />
          {me ? (
            // Logged-in: pick a registered vessel (its LOA sizes the swing circle, server-side).
            vessels.length > 0 ? (
              <label className="block">
                <span className="mb-1 block text-slate-600">Vessel</span>
                <select
                  aria-label="Choose a vessel"
                  required
                  className="w-full border rounded px-2 py-1"
                  value={vesselId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setVesselId(id);
                    const v = vessels.find((x) => x.id === id);
                    onVesselChange?.(id || null, v ? v.lengthFt : null);
                  }}
                >
                  <option value="">— select a vessel —</option>
                  {vessels.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name} ({v.lengthFt} ft)
                    </option>
                  ))}
                </select>
                <Link to="/account/vessels" className="mt-1 inline-block text-xs hover:underline" style={{ color: brand }}>
                  Add a vessel
                </Link>
              </label>
            ) : (
              <p className="rounded bg-slate-50 px-2 py-1 text-slate-600">
                You have no registered vessels.{" "}
                <Link to="/account/vessels" className="hover:underline" style={{ color: brand }}>
                  Add a vessel
                </Link>{" "}
                to apply.
              </p>
            )
          ) : (
            <>
              <input className="w-full border rounded px-2 py-1" required placeholder="Vessel name" value={vesselName} onChange={(e) => setVesselName(e.target.value)} />
              <input className="w-full border rounded px-2 py-1" required placeholder="Vessel type (e.g. sailboat)" value={vesselType} onChange={(e) => setVesselType(e.target.value)} />
              <input
                className="w-full border rounded px-2 py-1"
                required
                type="number"
                min="1"
                step="any"
                placeholder="Length overall (ft)"
                value={loaFt}
                onChange={(e) => {
                  const v = e.target.value;
                  setLoaFt(v);
                  onVesselChange?.(null, Number(v) || null);
                }}
              />
            </>
          )}
          <textarea className="w-full border rounded px-2 py-1" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
          <button disabled={busy || blocked || (!!me && !vesselId)} className="w-full rounded-lg px-3 py-2 text-white font-medium disabled:opacity-50" style={{ background: brand }}>
            {busy ? "Submitting…" : "Submit application"}
          </button>
        </form>
      )}
    </div>
  );
}
