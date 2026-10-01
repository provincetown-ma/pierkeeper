import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { serverField, serverMessage } from "../lib/apiCall";
import { money } from "../lib/format";
import { useFormErrors, fieldBorder, FieldError } from "../lib/formErrors";
import { Button } from "../ui/Button";
import { FormStep } from "../ui/FormStep";
import { useProfileCapture, ProfileCapture } from "../pages/ProfileCapture";
import { PermitChoice } from "./PermitChoice";
import type { PermitChoiceState } from "./usePermitChoice";

// ApplyQuickForm is the person's own apply form: the same quick form the harbormaster uses to
// issue a permit in the office (PermitChoice), then who you are, the estimated fee, and Submit.
// The /apply page shows it in full; the harbor map shows it `compact` in its side box, where the
// map itself places the mooring (`hostMap`). The caller owns the choice state (usePermitChoice),
// so the harbor map can drive it.
export function ApplyQuickForm({
  c,
  brand,
  loggedIn,
  authReady,
  compact = false,
  hostMap = false,
}: {
  c: PermitChoiceState;
  brand: string;
  loggedIn: boolean;
  authReady: boolean;
  compact?: boolean;
  hostMap?: boolean;
}) {
  const navigate = useNavigate();
  const flash = useFlash();
  const fe = useFormErrors();
  const cap = useProfileCapture(loggedIn, authReady);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<null | { waitlist: boolean }>(null);
  const [errorField, setErrorField] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [fee, setFee] = useState<number | null>(null);

  const t = c.type;
  const waitlist = t?.state === "waitlist";
  const loaFt = c.loaFt;

  // A refused spot stays marked until the person chooses another.
  useEffect(() => {
    if (errorField === "inventoryUnitId") {
      setErrorField(null);
      setErrorMessage(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.unitId]);

  // The estimated fee, priced by the server exactly as the grant bills it (a per-foot permit
  // needs the boat's length first).
  useEffect(() => {
    setFee(null);
    if (!t) return;
    const query: { loaFt?: number } = {};
    if (loaFt && loaFt > 0) query.loaFt = loaFt;
    void api.GET("/apply/permit-types/{id}/quote", { params: { path: { id: t.id }, query } }).then(({ data }) => {
      if (data) setFee(data.feeCents);
    });
  }, [t, loaFt]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || !t) return;
    fe.clearAll();
    setErrorField(null);
    setErrorMessage(null);
    const gap = c.missing();
    if (gap) {
      flash.error(gap);
      return;
    }
    let bad = false;
    if (!loggedIn && !email.trim()) {
      fe.setFieldError("email", "Email is required.");
      bad = true;
    }
    if (cap.validate(fe)) bad = true;
    if (bad) {
      flash.error("Please fix the highlighted fields.");
      return;
    }

    const sel = c.selection();
    const body: components["schemas"]["ApplyRequest"] = { permitTypeId: sel.permitTypeId, fieldValues: sel.fieldValues };
    if (sel.inventoryUnitId) body.inventoryUnitId = sel.inventoryUnitId;
    if (t.spatialMode === "mooring") {
      if (sel.mooringId) {
        body.kind = "claim_existing";
        body.mooringId = sel.mooringId;
      } else if (sel.point) {
        body.kind = "point";
        body.point = sel.point;
      }
    }
    // A saved boat goes by id: the server reads its length, so a person never sets their own price.
    if (sel.vesselId) body.vesselId = sel.vesselId;
    else if (sel.vessel) body.vessel = { name: sel.vessel.name, type: sel.vessel.type, loaFt: sel.vessel.loaFt ?? 0 };
    if (!loggedIn) body.applicant = { email: email.trim() };
    const profile = cap.payload();
    if (Object.keys(profile).length > 0) body.profile = profile;

    setBusy(true);
    const { data, error } = await api.POST("/applications", { body });
    setBusy(false);
    if (error || !data) {
      const msg = serverMessage(error) ?? "Couldn't send the application. Please try again.";
      setErrorField(serverField(error) ?? null);
      setErrorMessage(msg);
      flash.error(msg);
      // A spot taken a moment ago: read the types again so it shows as taken.
      if (serverField(error) === "inventoryUnitId") void c.reloadTypes();
      return;
    }
    // A signed-in person lands on the record, to see the cost and finish anything outstanding.
    if (loggedIn) {
      navigate(`/permits/${data.id}`);
      return;
    }
    setDone({ waitlist: data.status === "waitlisted" });
  }

  if (done) {
    return (
      <div role="status" aria-label="Application sent" className="rounded-lg border border-green-200 bg-green-50 p-4 text-sm text-green-800">
        <p className="font-medium">{done.waitlist ? "You're on the waitlist." : "Application sent."}</p>
        <p className="mt-1">
          {done.waitlist ? "We'll email you when a spot opens." : "The harbormaster reviews it and emails you as it moves along."} Check your inbox for a link to
          set your password and follow it.
        </p>
      </div>
    );
  }

  const gap = c.loaded ? c.missing() : null;

  return (
    <form onSubmit={submit} className={compact ? "space-y-4" : "space-y-4"} noValidate>
      <FormStep n={1} title="What and where" compact={compact}>
        <PermitChoice c={c} brand={brand} errorField={errorField} errorMessage={errorMessage} compact={compact} hostMap={hostMap} />
      </FormStep>

      {t && (
        <FormStep n={2} title="You" compact={compact}>
          <div className="space-y-3 text-sm">
            {!loggedIn && (
              <>
                <label className="block">
                  <span className="mb-1 block text-slate-600">
                    Email<span className="text-red-500"> *</span>
                  </span>
                  <input
                    id="apply-email"
                    type="email"
                    autoComplete="email"
                    className={`w-full rounded-lg border px-3 py-2 ${fieldBorder(fe.errors.email)}`}
                    placeholder="you@example.com"
                    value={email}
                    onChange={(e) => {
                      fe.clearField("email");
                      setEmail(e.target.value);
                    }}
                  />
                  <FieldError msg={fe.errors.email} />
                </label>
                <p className="text-xs text-slate-500">
                  Have an account?{" "}
                  <Link to={`/login?next=${encodeURIComponent(window.location.pathname)}`} className="underline" style={{ color: brand }}>
                    Sign in
                  </Link>{" "}
                  to use your saved boats and details.
                </p>
              </>
            )}
            <ProfileCapture cap={cap} fe={fe} />
          </div>
        </FormStep>
      )}

      {t && (
        <div className={compact ? "space-y-2" : "flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-white p-5 shadow-sm"}>
          <div className="text-sm" aria-label="Estimated fee">
            <span className="text-slate-500">Estimated fee </span>
            <span className="font-semibold text-slate-800">
              {fee == null ? "…" : money(fee)}
            </span>
            <span className="block text-xs text-slate-400">
              {t.pricingMode === "per_foot" && !(loaFt && loaFt > 0)
                ? `${money(t.priceCents)} per foot. Add your boat to see the fee.`
                : "Billed when the harbormaster approves it."}
            </span>
          </div>
          <Button type="submit" disabled={busy || !!gap} style={{ background: brand }} className={compact ? "w-full" : ""}>
            {busy ? "Sending…" : waitlist ? "Join the waitlist" : "Submit application"}
          </Button>
          {gap && <p className="w-full text-xs text-slate-500">{gap}</p>}
        </div>
      )}
    </form>
  );
}
