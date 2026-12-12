import { useEffect, useState } from "react";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import type { components } from "@harbor/core";

type Settings = components["schemas"]["TrackerEmailSettings"];
type Kind = "newItems" | "newComments";

const KINDS: { key: Kind; label: string; on: string; off: string }[] = [
  { key: "newItems", label: "Email me when another super user files an item",
    on: "You will get the emails about new items.", off: "You will not get the emails about new items." },
  { key: "newComments", label: "Email me when another super user adds a comment",
    on: "You will get the emails about new comments.", off: "You will not get the emails about new comments." },
];

// The tracker emails of the super user who looks (#303, #314), kind by kind. The setting is for their
// own account only. Each email also has an Unsubscribe link for its kind.
export function EmailSetting() {
  const flash = useFlash();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void api.GET("/admin/tracker/email-settings").then(({ data }) => {
      if (data) setSettings(data);
    });
  }, []);

  async function change(kind: (typeof KINDS)[number], next: boolean) {
    setBusy(true);
    await apiCall(() => api.PUT("/admin/tracker/email-settings", { body: { [kind.key]: next } }), {
      flash,
      success: next ? kind.on : kind.off,
      onSuccess: (data) => data && setSettings(data),
    });
    setBusy(false);
  }

  if (!settings) return null;
  return (
    <fieldset className="mb-4 flex flex-wrap gap-x-6 gap-y-1 text-sm text-tideline-slate">
      <legend className="sr-only">Tracker emails</legend>
      {KINDS.map((k) => (
        <label key={k.key} className="flex items-center gap-2">
          <input type="checkbox" checked={settings[k.key]} disabled={busy} onChange={(e) => void change(k, e.target.checked)} className="accent-tideline-abyss" />
          {k.label}
        </label>
      ))}
    </fieldset>
  );
}
