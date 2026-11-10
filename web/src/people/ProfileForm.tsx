import { useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { useFormErrors } from "../lib/formErrors";
import { requiredAtSubmit } from "../lib/fieldRequirement";
import { coerceProfileValues, isEmptyProfileValue, serializeProfileValues } from "../lib/profile";
import { normalizePhone, PHONE_ERROR } from "../lib/phone";
import { Button } from "../ui/Button";
import { DynamicField, type FieldKind } from "../ui/DynamicField";

type ProfileField = components["schemas"]["ProfileField"];
type MyProfile = components["schemas"]["MyProfile"];

// ProfileForm edits a person's profile against the municipality's schema. One form serves
// both contexts: without `userId` it saves the signed-in person's own profile (PUT /me/profile);
// with `userId` an admin saves that user's profile (PUT /admin/users/{id}/profile). The
// server is the source of truth for the required fields; this only checks them first.
export function ProfileForm({
  fields,
  initial,
  userId,
  submitLabel = "Save",
  idPrefix = "profile",
  onSaved,
  onCancel,
}: {
  fields: ProfileField[];
  initial: Record<string, unknown>;
  userId?: string;
  submitLabel?: string;
  idPrefix?: string;
  onSaved?: (saved: MyProfile | undefined) => void;
  onCancel?: () => void;
}) {
  const flash = useFlash();
  const fe = useFormErrors();
  const [values, setValues] = useState<Record<string, unknown>>(() => coerceProfileValues(fields, initial));
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    fe.clearAll();
    let firstErr: string | null = null;
    for (const f of fields) {
      if (requiredAtSubmit(f.requirement) && isEmptyProfileValue(f.type, values[f.key])) {
        fe.setFieldError(`field.${f.key}`, "This field is required.");
        if (!firstErr) firstErr = f.key;
        continue;
      }
      // The phone is the phone of the account: the server refuses a value that is not a phone
      // number, so say why here, under the field.
      const v = values[f.key];
      if (f.key === "phone" && typeof v === "string" && v.trim() !== "" && normalizePhone(v) === null) {
        fe.setFieldError(`field.${f.key}`, PHONE_ERROR);
        if (!firstErr) firstErr = f.key;
      }
    }
    if (firstErr) {
      flash.error("Please check the marked fields.");
      const el = document.getElementById(`${idPrefix}-${firstErr}`);
      el?.scrollIntoView?.({ block: "center" });
      el?.focus();
      return;
    }

    const body = { values: serializeProfileValues(fields, values) };
    setBusy(true);
    await apiCall(
      () => (userId ? api.PUT("/admin/users/{id}/profile", { params: { path: { id: userId } }, body }) : api.PUT("/me/profile", { body })),
      {
        flash,
        success: userId ? "Profile updated." : "Profile saved.",
        errors: { 400: "Please check the required fields and try again." },
        onSuccess: (data) => onSaved?.(data as MyProfile | undefined),
      },
    );
    setBusy(false);
  }

  return (
    <form onSubmit={submit} className="space-y-4 text-sm">
      {fields.length === 0 ? (
        <p className="text-slate-400">No profile details are collected yet.</p>
      ) : (
        fields.map((f) => (
          <DynamicField
            key={f.key}
            field={{
              key: f.key,
              label: f.label,
              type: f.type as FieldKind,
              required: requiredAtSubmit(f.requirement),
              options: f.options,
            }}
            value={values[f.key]}
            onChange={(v) => {
              fe.clearField(`field.${f.key}`);
              setValues((s) => ({ ...s, [f.key]: v }));
            }}
            error={fe.errors[`field.${f.key}`]}
            idPrefix={idPrefix}
          />
        ))
      )}
      <div className="flex gap-2 pt-2">
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : submitLabel}
        </Button>
        {onCancel && (
          <Button type="button" variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
