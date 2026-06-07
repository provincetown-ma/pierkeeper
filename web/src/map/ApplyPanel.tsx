import { useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useAuth } from "../auth/AuthProvider";
import { useFlash } from "../flash/FlashProvider";
import { geo, type Point } from "../lib/geojson";
import type { MapPick } from "./MapView";

// ApplyPanel turns a map pick into a submitted application. Point picks are previewed
// against the server validator (a point is placeable iff inside a mooring field); the
// server is the source of truth on submit.
export function ApplyPanel({
  pick,
  brand,
  onClose,
}: {
  pick: MapPick & { valid?: boolean; reasons?: string[] };
  brand: string;
  onClose: () => void;
}) {
  const { me } = useAuth();
  const flash = useFlash();
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [vesselName, setVesselName] = useState("");
  const [vesselType, setVesselType] = useState("");
  const [loaFt, setLoaFt] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const blocked = pick.kind === "point" && pick.valid === false;

  // Friendly copy for the server's placement-failure reason codes.
  const reasonText = (r: string): string =>
    ({
      outside_mooring_field: "Pick a spot inside a mooring field",
      in_restricted_area: "That spot is in a restricted area",
      too_close_to_mooring: "That spot is too close to an existing mooring",
    }[r] ?? r);

  async function submit(e: FormEvent) {
    e.preventDefault();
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
    body.phone = phone;
    body.vessel = { name: vesselName, type: vesselType, loaFt: Number(loaFt) };
    if (!me) body.applicant = { email, displayName: name };

    const { response } = await api.POST("/applications", { body });
    setBusy(false);
    if (response.status === 200) setDone(true);
    else if (response.status === 409) flash.error("That mooring is no longer available.");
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
          {pick.kind === "mooring" && pick.status !== "available" && (
            <div className="rounded bg-red-50 text-red-700 px-2 py-1">This mooring isn't available.</div>
          )}
          {!me ? (
            <>
              <input className="w-full border rounded px-2 py-1" required placeholder="Full name" value={name} onChange={(e) => setName(e.target.value)} />
              <input className="w-full border rounded px-2 py-1" type="email" required placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
            </>
          ) : (
            <p className="text-slate-500">Applying as <span className="font-medium">{me.email}</span></p>
          )}
          <input className="w-full border rounded px-2 py-1" required placeholder="Phone number" value={phone} onChange={(e) => setPhone(e.target.value)} />
          <input className="w-full border rounded px-2 py-1" required placeholder="Vessel name" value={vesselName} onChange={(e) => setVesselName(e.target.value)} />
          <input className="w-full border rounded px-2 py-1" required placeholder="Vessel type (e.g. sailboat)" value={vesselType} onChange={(e) => setVesselType(e.target.value)} />
          <input className="w-full border rounded px-2 py-1" required type="number" min="1" step="any" placeholder="Length overall (ft)" value={loaFt} onChange={(e) => setLoaFt(e.target.value)} />
          <textarea className="w-full border rounded px-2 py-1" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
          <button disabled={busy || blocked} className="w-full rounded-lg px-3 py-2 text-white font-medium disabled:opacity-50" style={{ background: brand }}>
            {busy ? "Submitting…" : "Submit application"}
          </button>
        </form>
      )}
    </div>
  );
}
