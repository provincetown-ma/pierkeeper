import { useCallback, useEffect, useRef, useState } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { serverField, serverMessage } from "../lib/apiCall";
import { useFormErrors } from "../lib/formErrors";
import { formatPhone, normalizePhone, PHONE_ERROR } from "../lib/phone";
import { useAutosave } from "../lib/useAutosave";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { DetailRow } from "../ui/DetailRow";
import { SaveStatus } from "../ui/SaveStatus";
import { TextField } from "../ui/TextField";
import AddEmailForm from "./AddEmailForm";
import { PersonSection } from "./PersonHeader";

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
      const message = serverMessage(res.error);
      if (serverField(res.error) === "phone" && message) {
        fe.setFieldError("phone", message);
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
    <PersonSection title="Contact">
      <Card className="p-4">
        <div role="region" aria-label="Contact" className="space-y-3 text-sm">
          <dl className="space-y-2 [&_dd]:min-w-0 [&_dd]:wrap-anywhere">
            {user.email && <DetailRow label="Email" value={<a className="underline" href={`mailto:${user.email}`}>{user.email}</a>} />}
            <DetailRow
              label="Phone"
              value={
                <span className="inline-flex items-center gap-3">
                  {user.phone ? <a className="underline" href={`tel:${user.phone}`}>{current}</a> : <span className="text-slate-500">None</span>}
                  {!editing && !locked && (
                    <button type="button" className="text-slate-500 underline" onClick={edit}>
                      Edit phone
                    </button>
                  )}
                </span>
              }
            />
          </dl>
          {locked && <p role="note" className="text-slate-600">{locked}</p>}
          {editing && !locked && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void autosave.flush();
              }}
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
                <Button type="button" size="sm" onClick={() => void doneEdit()}>
                  Done
                </Button>
                <SaveStatus status={autosave.status} error={autosave.error} onRetry={() => void autosave.retry()} />
              </div>
            </form>
          )}
          {!user.email && (
            <div className="border-t pt-3">
              <p className={locked ? "text-slate-700" : "mb-3 text-slate-700"}>No email. This person cannot sign in.</p>
              {!locked && <AddEmailForm userId={user.id} embedded onAdded={onChange} />}
            </div>
          )}
        </div>
      </Card>
    </PersonSection>
  );
}
