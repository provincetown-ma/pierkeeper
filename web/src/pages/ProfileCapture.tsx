import { requiredAtSubmit } from "../lib/fieldRequirement";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { DynamicField, type DynField, type FieldKind } from "../ui/DynamicField";
import { type useFormErrors } from "../lib/formErrors";
import { normalizePhone, PHONE_ERROR } from "../lib/phone";
import {
  isEmptyProfileValue,
  coerceProfileValues,
  serializeProfileValues,
  missingRequired,
} from "../lib/profile";

type ProfileField = components["schemas"]["ProfileField"];
type ProfileSchema = components["schemas"]["MyProfile"];

/**
 * Apply-time applicant-profile capture (Phase 4), shared by the apply quick form
 * (permitform/ApplyQuickForm, on /apply and the harbor map) — convention #15.
 *
 * Fetches the tenant's profile schema: anonymous → public `GET /profile-fields`
 * (no stored values); logged-in → `GET /me/profile` (schema + the user's stored
 * values to prefill + know what's already complete). It then exposes ONLY the
 * still-missing REQUIRED fields (`asked`) so a logged-in applicant with a complete
 * profile is never re-asked, and one missing a single field is asked only for that
 * one. Optional fields are never collected at apply time (they live on /account/profile).
 */
export function useProfileCapture(loggedIn: boolean, enabled: boolean = true) {
  const [fields, setFields] = useState<ProfileField[]>([]);
  const [stored, setStored] = useState<Record<string, unknown>>({});
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void (async () => {
      if (loggedIn) {
        const { data, response } = await api.GET("/me/profile");
        if (cancelled) return;
        if (response.ok && data) {
          const p = data as ProfileSchema;
          setFields(p.fields ?? []);
          setStored((p.values ?? {}) as Record<string, unknown>);
        }
      } else {
        const { data, response } = await api.GET("/profile-fields");
        if (cancelled) return;
        if (response.ok && data) setFields((data.fields as ProfileField[]) ?? []);
      }
      if (!cancelled) setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [loggedIn, enabled]);

  // The required fields that still need a value (anonymous: all required; logged-in:
  // only those the stored profile doesn't already satisfy).
  const asked = loggedIn ? missingRequired(fields, stored) : fields.filter((f) => requiredAtSubmit(f.requirement));

  // A logged-in applicant whose required profile is already complete.
  const allComplete = loggedIn && fields.length > 0 && asked.length === 0;

  const setValue = useCallback((key: string, v: unknown) => {
    setValues((s) => ({ ...s, [key]: v }));
  }, []);

  // Validate the asked fields; returns the first errored `field.<key>` key (or null).
  const validate = useCallback(
    (fe: ReturnType<typeof useFormErrors>): string | null => {
      let first: string | null = null;
      for (const f of asked) {
        const val = values[f.key];
        if (isEmptyProfileValue(f.type, val)) {
          const k = `field.${f.key}`;
          fe.setFieldError(k, "This field is required.");
          if (!first) first = k;
          continue;
        }
        if (f.key === "phone" && typeof val === "string" && val.trim() !== "" && normalizePhone(val) === null) {
          const k = `field.${f.key}`;
          fe.setFieldError(k, PHONE_ERROR);
          if (!first) first = k;
        }
      }
      return first;
    },
    [asked, values],
  );

  // The `profile` payload to merge into the ApplyRequest (only the asked fields).
  const payload = useCallback(
    () => serializeProfileValues(asked, values),
    [asked, values],
  );

  return { ready, fields, asked, allComplete, values, setValue, validate, payload, stored };
}

/** Renders the still-missing required profile fields (the address sub-form included). */
export function ProfileCapture({
  cap,
  fe,
  idPrefix = "apply-profile",
}: {
  cap: ReturnType<typeof useProfileCapture>;
  fe: ReturnType<typeof useFormErrors>;
  idPrefix?: string;
}) {
  const brand = useBrand();
  if (!cap.ready) return null;

  if (cap.allComplete) {
    return (
      <p className="text-xs text-slate-400">
        Using your saved profile.{" "}
        <Link to="/account/profile" className="underline" style={{ color: brand }}>
          Update your details
        </Link>
        .
      </p>
    );
  }

  if (cap.asked.length === 0) return null;

  return (
    <div className="space-y-3">
      {cap.asked.length > 0 && (
        <p className="text-xs text-slate-500">We just need a couple more details for your profile.</p>
      )}
      {cap.asked.map((f) => (
        <DynamicField
          key={f.key}
          field={{
            key: f.key,
            label: f.label,
            type: f.type as FieldKind,
            required: true,
            options: f.options,
            config: f.config as DynField["config"],
          }}
          value={cap.values[f.key]}
          onChange={(v) => {
            fe.clearField(`field.${f.key}`);
            cap.setValue(f.key, v);
          }}
          error={fe.errors[`field.${f.key}`]}
          idPrefix={idPrefix}
        />
      ))}
      <p className="text-xs text-slate-400">
        You can finish the rest of your profile later on your{" "}
        <Link to="/account/profile" className="underline" style={{ color: brand }}>
          profile page
        </Link>
        .
      </p>
    </div>
  );
}

// `coerceProfileValues` is re-exported for symmetry with MyProfile; not used here yet
// but kept available for callers that want to prefill non-asked fields.
export { coerceProfileValues };
