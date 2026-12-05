import { useEffect, useState } from "react";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";

// The tracker emails of the super user who looks (#303): on, they get an email when another
// super user files an item or adds a comment. The setting is for their own account only.
export function EmailSetting() {
  const flash = useFlash();
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void api.GET("/admin/tracker/email-settings").then(({ data }) => {
      if (data) setOn(data.emailsEnabled);
    });
  }, []);

  async function change(next: boolean) {
    setBusy(true);
    await apiCall(() => api.PUT("/admin/tracker/email-settings", { body: { emailsEnabled: next } }), {
      flash,
      success: next ? "You will get the tracker emails." : "You will not get the tracker emails.",
      onSuccess: (data) => data && setOn(data.emailsEnabled),
    });
    setBusy(false);
  }

  if (on === null) return null;
  return (
    <label className="mb-4 flex items-center gap-2 text-sm text-slate-700">
      <input type="checkbox" checked={on} disabled={busy} onChange={(e) => void change(e.target.checked)} />
      Email me when another super user files an item or adds a comment
    </label>
  );
}
