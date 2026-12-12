import { useCallback, useEffect, useRef, useState } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { serverField, serverMessage } from "../lib/apiCall";
import { useFormErrors } from "../lib/formErrors";
import { requiredAtSubmit } from "../lib/fieldRequirement";
import { coerceProfileValues, isEmptyProfileValue, serializeProfileValues } from "../lib/profile";
import { normalizePhone, PHONE_ERROR } from "../lib/phone";
import { useAutosave } from "../lib/useAutosave";
import { DynamicField, type DynField, type FieldKind } from "../ui/DynamicField";
import { FormShell } from "../ui/FormShell";
import { SaveStatus } from "../ui/SaveStatus";

type ProfileField = components["schemas"]["ProfileField"];
type MyProfile = components["schemas"]["MyProfile"];

function isDiscreteField(type: ProfileField["type"]): boolean {
  return type === "select" || type === "boolean" || type === "document";
}

// ProfileForm edits a person's profile against the municipality's schema. One form serves
// both contexts: without `userId` it saves the signed-in person's own profile (PUT /me/profile);
// with `userId` an admin saves that user's profile (PUT /admin/users/{id}/profile). The
// server is the source of truth for the required fields; this checks them before autosaving.
export function ProfileForm({
  fields,
  initial,
  userId,
  idPrefix = "profile",
  embedded,
  onSaved,
  onDone,
  onCancel,
}: {
  fields: ProfileField[];
  initial: Record<string, unknown>;
  userId?: string;
  idPrefix?: string;
  embedded?: boolean;
  onSaved?: (saved: MyProfile | undefined) => void;
  onDone?: () => void;
  onCancel?: () => void;
}) {
  const fe = useFormErrors();
  const [values, setValues] = useState<Record<string, unknown>>(() => coerceProfileValues(fields, initial));
  const valuesRef = useRef(values);
  valuesRef.current = values;
  const close = onDone ?? onCancel;

  const validate = useCallback((): boolean => {
    const cur = valuesRef.current;
    const errs: Record<string, string> = {};
    for (const f of fields) {
      if (requiredAtSubmit(f.requirement) && isEmptyProfileValue(f.type, cur[f.key])) {
        errs[`field.${f.key}`] = "This field is required.";
        continue;
      }
      // The phone is the phone of the account: the server refuses a value that is not a phone
      // number, so show the error under the field without sending invalid data.
      const v = cur[f.key];
      if (f.key === "phone" && typeof v === "string" && v.trim() !== "" && normalizePhone(v) === null) {
        errs[`field.${f.key}`] = PHONE_ERROR;
      }
    }
    if (Object.keys(errs).length > 0) {
      for (const [k, msg] of Object.entries(errs)) {
        fe.setFieldError(k, msg);
      }
      return false;
    }
    return true;
  }, [fe, fields]);

  const saveProfile = useCallback(async () => {
    fe.clearAll();
    const body = { values: serializeProfileValues(fields, valuesRef.current) };
    const res = userId
      ? await api.PUT("/admin/users/{id}/profile", { params: { path: { id: userId } }, body })
      : await api.PUT("/me/profile", { body });
    if (!res.response.ok) {
      const field = serverField(res.error);
      const message = serverMessage(res.error);
      if (field && message) {
        const normalized = field.replace(/^values\./, "");
        const key = normalized.startsWith("field.") ? normalized : `field.${normalized}`;
        fe.setFieldError(key, message);
      }
      return { ok: false, error: message ?? "Could not save profile." };
    }
    onSaved?.(res.data as MyProfile | undefined);
    return { ok: true };
  }, [fe, fields, onSaved, userId]);

  const autosave = useAutosave({
    save: saveProfile,
    validate,
    enabled: fields.length > 0,
  });

  // Reset draft and autosave state only when switching to another person.
  const prevUserIdRef = useRef(userId);
  useEffect(() => {
    if (prevUserIdRef.current === userId) return;
    prevUserIdRef.current = userId;
    const next = coerceProfileValues(fields, initial);
    valuesRef.current = next;
    setValues(next);
    fe.clearAll();
    autosave.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  async function handleDone() {
    const ok = await autosave.flush();
    if (ok) close?.();
  }

  return (
    <FormShell
      embedded={embedded}
      onSubmit={(e) => {
        e?.preventDefault();
        void autosave.flush();
      }}
      className="space-y-4 text-sm [&_label>span]:text-xs [&_label>span]:font-medium [&_label>span]:text-tideline-slate [&_input:not([type=checkbox]):not([type=file])]:min-h-11 [&_input:not([type=checkbox]):not([type=file])]:bg-tideline-paper [&_input:not([type=checkbox]):not([type=file])]:text-tideline-abyss sm:[&_input:not([type=checkbox]):not([type=file])]:min-h-10 [&_select]:min-h-11 [&_select]:bg-tideline-paper [&_select]:text-tideline-abyss sm:[&_select]:min-h-10 [&_input]:focus-visible:outline-2 [&_input]:focus-visible:outline-offset-2 [&_input]:focus-visible:outline-tideline-magenta [&_select]:focus-visible:outline-2 [&_select]:focus-visible:outline-offset-2 [&_select]:focus-visible:outline-tideline-magenta"
    >
      {fields.length === 0 ? (
        <p className="text-tideline-muted">No profile details are collected yet.</p>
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
              config: f.config as DynField["config"],
            }}
            value={values[f.key]}
            onChange={(v) => {
              fe.clearField(`field.${f.key}`);
              const next = { ...valuesRef.current, [f.key]: v };
              valuesRef.current = next;
              setValues(next);
              if (isDiscreteField(f.type)) {
                void autosave.saveNow();
              } else {
                autosave.schedule();
              }
            }}
            onBlur={isDiscreteField(f.type) ? undefined : () => void autosave.flush()}
            error={fe.errors[`field.${f.key}`]}
            idPrefix={idPrefix}
          />
        ))
      )}
      <div className="flex flex-wrap items-center gap-3 pt-2">
        {close && (
          <button
            type="button"
            onClick={() => void handleDone()}
            className="inline-flex min-h-11 items-center justify-center rounded-lg border border-tideline-line bg-tideline-paper px-3.5 py-2 text-xs font-medium text-tideline-abyss transition-colors hover:bg-tideline-fog focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta sm:min-h-10 motion-reduce:transition-none"
          >
            Done
          </button>
        )}
        <SaveStatus status={autosave.status} error={autosave.error} onRetry={() => void autosave.retry()} />
      </div>
    </FormShell>
  );
}
