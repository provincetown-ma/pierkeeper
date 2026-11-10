import { useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverField } from "../lib/apiCall";
import { useFormErrors } from "../lib/formErrors";
import { formatPhone } from "../lib/phone";
import { Card } from "../ui/Card";
import { DetailRow } from "../ui/DetailRow";
import { SaveButton } from "../ui/SaveButton";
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
  const flash = useFlash();
  const fe = useFormErrors();
  const [editing, setEditing] = useState(false);
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const current = formatPhone(user.phone);
  const locked = user.contactLockedReason || "";
  // Edited = the text differs from what is stored. A typed number compares by its text.
  const dirty = phone.trim() !== current;

  function edit() {
    setPhone(current);
    fe.clearAll();
    setEditing(true);
  }

  async function savePhone(e: FormEvent) {
    e.preventDefault();
    if (!dirty || busy) return;
    fe.clearAll();
    setBusy(true);
    const res = await apiCall(
      () => api.PUT("/admin/users/{id}/contact", { params: { path: { id: user.id } }, body: { phone: phone.trim() } }),
      {
        flash,
        onError: (_status, body) => {
          const message = (body as { message?: string } | undefined)?.message;
          if (serverField(body) === "phone" && message) {
            fe.setFieldError("phone", message);
            return true;
          }
          return false;
        },
      },
    );
    setBusy(false);
    if (!res.response.ok || !res.data) return;
    flash.success("Phone saved.");
    setPhone(formatPhone(res.data.phone));
    onChange(res.data);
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
            <form onSubmit={(e) => void savePhone(e)}>
              <TextField
                label="Phone"
                id={`phone-${user.id}`}
                type="tel"
                autoComplete="off"
                placeholder="508-555-0142"
                value={phone}
                onChange={(e) => { fe.clearField("phone"); setPhone(e.target.value); }}
                error={fe.errors.phone}
              />
              <div className="flex items-center gap-3">
                <SaveButton dirty={dirty} busy={busy} />
                <button type="button" className="text-slate-500 underline" onClick={() => setEditing(false)}>
                  Close
                </button>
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
