import { useCallback, useEffect, useRef, useState } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { serverField, serverMessage } from "../lib/apiCall";
import { useFormErrors } from "../lib/formErrors";
import { formatPhone, normalizePhone, PHONE_ERROR } from "../lib/phone";
import { useAutosave } from "../lib/useAutosave";
import { DetailRow } from "../ui/DetailRow";
import { FormShell } from "../ui/FormShell";
import { SaveStatus } from "../ui/SaveStatus";
import { TextField } from "../ui/TextField";
import { DetailsCard } from "../tideline/DetailsLayout";
import { StateGlyph } from "../tideline/StateGlyph";
import AddEmailForm from "./AddEmailForm";

const TIDELINE_LINK_CLASS =
  "font-medium text-tideline-abyss underline decoration-tideline-line underline-offset-3 transition-colors hover:text-tideline-magenta-hover hover:decoration-tideline-magenta-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta rounded-xs motion-reduce:transition-none";

const TIDELINE_SECONDARY_BTN =
  "inline-flex min-h-11 items-center justify-center rounded-lg border border-tideline-line bg-tideline-paper px-3 py-1.5 text-xs font-medium text-tideline-abyss transition-colors hover:bg-tideline-fog focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta sm:min-h-9 motion-reduce:transition-none";

type AdminUser = components["schemas"]["AdminUser"];

/**
 * The contact details of a person, for a town admin: the email (or a form to add one when the
 * person has none) and the phone, edited in place. The server changes the email only while the
 * person has none. `onChange` gets the updated person. When the server says the contact details
 * are locked (the account has a password, or records in other towns), the page shows that
 * sentence and offers no edit: only the person can change them.
 */
export function PersonContactSection({ user, onChange }: { user: AdminUser; onChange: (u: AdminUser) => void }) {
  const fe = useFormErrors();
  const [editing, setEditing] = useState(false);
  const [phone, setPhone] = useState("");
  const phoneRef = useRef(phone);
  phoneRef.current = phone;
  const current = formatPhone(user.phone);
  const locked = user.contactLockedReason || "";

  const validatePhone = useCallback((): boolean => {
    const trimmed = phoneRef.current.trim();
    if (trimmed === "") {
      if (!user.email) {
        fe.setFieldError("phone", "A person needs a phone number or an email address.");
        return false;
      }
      return true;
    }
    if (normalizePhone(trimmed) === null) {
      fe.setFieldError("phone", PHONE_ERROR);
      return false;
    }
    return true;
  }, [fe, user.email]);

  const savePhone = useCallback(async () => {
    fe.clearAll();
    const res = await api.PUT("/admin/users/{id}/contact", {
      params: { path: { id: user.id } },
      body: { phone: phoneRef.current.trim() },
    });
    if (!res.response.ok || !res.data) {
      const field = serverField(res.error);
      const message = serverMessage(res.error);
      if (field === "phone" && message) {
        fe.setFieldError("phone", message);
      } else if (field && message) {
        fe.setFieldError(field, message);
      }
      return { ok: false, error: message ?? "Could not save phone number." };
    }
    onChange(res.data);
    return { ok: true };
  }, [fe, onChange, user.id]);

  const autosave = useAutosave({
    save: savePhone,
    validate: validatePhone,
    enabled: editing && !locked,
  });

  const prevUserIdRef = useRef(user.id);
  useEffect(() => {
    if (prevUserIdRef.current === user.id) return;
    prevUserIdRef.current = user.id;
    setEditing(false);
    setPhone("");
    phoneRef.current = "";
    fe.clearAll();
    autosave.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user.id]);

  function edit() {
    fe.clearAll();
    autosave.reset();
    setPhone(current);
    phoneRef.current = current;
    setEditing(true);
  }

  async function doneEdit() {
    const ok = await autosave.flush();
    if (ok) setEditing(false);
  }

  return (
    <DetailsCard title="Contact">
      <div className="space-y-3 text-sm">
        <dl className="space-y-2 [&_dd]:min-w-0 [&_dd]:wrap-anywhere [&_dd]:font-medium [&_dd]:text-tideline-abyss [&_dt]:text-tideline-muted">
          {user.email && (
            <DetailRow
              label="Email"
              value={
                <a className={TIDELINE_LINK_CLASS} href={`mailto:${user.email}`}>
                  {user.email}
                </a>
              }
            />
          )}
          <DetailRow
            label="Phone"
            value={
              <span className="inline-flex flex-wrap items-center gap-3">
                {user.phone ? (
                  <a className={`${TIDELINE_LINK_CLASS} tideline-tabular`} href={`tel:${user.phone}`}>
                    {current}
                  </a>
                ) : (
                  <span className="text-tideline-muted">None</span>
                )}
                {!editing && !locked && (
                  <button
                    type="button"
                    className="inline-flex min-h-11 items-center rounded-xs text-xs font-medium text-tideline-slate underline decoration-tideline-line underline-offset-3 transition-colors hover:text-tideline-magenta-hover hover:decoration-tideline-magenta-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta sm:min-h-0 motion-reduce:transition-none"
                    onClick={edit}
                  >
                    Edit phone
                  </button>
                )}
              </span>
            }
          />
        </dl>
        {locked && <p role="note" className="text-tideline-slate">{locked}</p>}
        {editing && !locked && (
          <FormShell
            onSubmit={(e) => {
              e?.preventDefault();
              void autosave.flush();
            }}
            className="space-y-3 [&_input]:min-h-11 [&_input]:border-tideline-line [&_input]:bg-tideline-paper [&_input]:text-tideline-abyss sm:[&_input]:min-h-10 [&_label>span]:text-xs [&_label>span]:font-medium [&_label>span]:text-tideline-slate"
          >
            <TextField
              label="Phone"
              id={`phone-${user.id}`}
              type="tel"
              autoComplete="off"
              placeholder="508-555-0142"
              value={phone}
              onChange={(e) => {
                const val = e.target.value;
                fe.clearField("phone");
                setPhone(val);
                phoneRef.current = val;
                autosave.schedule();
              }}
              onBlur={() => void autosave.flush()}
              error={fe.errors.phone}
            />
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" className={TIDELINE_SECONDARY_BTN} onClick={() => void doneEdit()}>
                Done
              </button>
              <SaveStatus status={autosave.status} error={autosave.error} onRetry={() => void autosave.retry()} />
            </div>
          </FormShell>
        )}
        {!user.email && (
          <div className="border-t border-tideline-line pt-3">
            <div className={locked ? "" : "mb-3"}>
              <StateGlyph state="open" label="No email. This person cannot sign in." size="sm" />
            </div>
            {!locked && <AddEmailForm userId={user.id} embedded tideline onAdded={onChange} />}
          </div>
        )}
      </div>
    </DetailsCard>
  );
}
