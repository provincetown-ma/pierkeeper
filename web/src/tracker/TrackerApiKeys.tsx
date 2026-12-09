import { useEffect, useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverField, serverMessage } from "../lib/apiCall";
import { useFormErrors } from "../lib/formErrors";
import { formatMoment } from "../lib/format";
import { apiUrl } from "../lib/appBase";
import { StateGlyph } from "../tideline/StateGlyph";
import { PageShell } from "../ui/PageShell";
import { Button } from "../ui/Button";
import { TextField } from "../ui/TextField";
import {
  tidelineCardClass,
  tidelinePrimaryButtonClass,
  tidelineSecondaryButtonClass,
  tidelineSurfaceClass,
} from "./shared";

type ApiKey = components["schemas"]["TrackerApiKey"];

// The API keys of the tracker (#305, #314). A super user creates a key for an agent and revokes it.
// The page shows a new key one time: the server keeps only its hash.
export default function TrackerApiKeys() {
  usePageTitle("Tracker API keys");
  const flash = useFlash();
  const fe = useFormErrors();
  const [keys, setKeys] = useState<ApiKey[] | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState<{ name: string; token: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const load = async () => {
    const { data } = await api.GET("/admin/tracker/api-keys");
    setKeys(data ?? []);
  };
  useEffect(() => {
    void load();
  }, []);

  async function create(e: FormEvent) {
    e.preventDefault();
    fe.clearAll();
    if (!name.trim()) {
      fe.setFieldError("name", "Enter a name for the key, for example the name of the agent.");
      return;
    }
    setBusy(true);
    await apiCall(() => api.POST("/admin/tracker/api-keys", { body: { name: name.trim() } }), {
      flash,
      success: "Key created. Copy it now.",
      onSuccess: (data) => {
        if (!data) return;
        setFresh({ name: data.key.name, token: data.token });
        setCopied(false);
        setName("");
        setKeys((cur) => [data.key, ...(cur ?? [])]);
      },
      onError: (_status, err) => {
        const field = serverField(err);
        if (field) fe.setFieldError(field, serverMessage(err) ?? "Check this field.");
        return false;
      },
    });
    setBusy(false);
  }

  async function revoke(k: ApiKey) {
    if (!window.confirm(`Revoke the key "${k.name}"? An agent that uses it stops at once.`)) return;
    await apiCall(() => api.POST("/admin/tracker/api-keys/{id}/revoke", { params: { path: { id: k.id } } }), {
      flash,
      success: `Key "${k.name}" revoked.`,
      onSuccess: () => void load(),
    });
  }

  async function copy() {
    if (!fresh) return;
    try {
      await navigator.clipboard.writeText(fresh.token);
      setCopied(true);
    } catch {
      flash.error("The browser did not copy the key. Select the key and copy it.");
    }
  }

  return (
    <PageShell title="Tracker API keys" backLink={{ to: "/console/tracker", label: "Tracker" }} maxWidth="max-w-none"
      subtitle="An agent uses a key to list items, read an item, add a comment and change the status. The key gives no other access.">
      <div className={tidelineSurfaceClass}>
        {fresh && (
          <section aria-label="New key" className="mb-4 rounded-xl border border-tideline-magenta bg-tideline-paper p-4">
            <div className="mb-1.5 flex flex-wrap items-center gap-2">
              <StateGlyph state="asked_for" label="Copy key now" size="sm" />
            </div>
            <p className="text-sm font-medium text-tideline-abyss">Copy the key "{fresh.name}" now. The page shows it only this one time.</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <code className="tideline-mono min-w-0 flex-1 break-all rounded-sm border border-tideline-line bg-tideline-fog px-2 py-1 text-sm text-tideline-abyss">{fresh.token}</code>
              <Button type="button" size="sm" className={tidelinePrimaryButtonClass} onClick={() => void copy()}>{copied ? "Copied" : "Copy"}</Button>
              <Button type="button" size="sm" variant="secondary" className={tidelineSecondaryButtonClass} onClick={() => setFresh(null)}>Done</Button>
            </div>
            <p className="mt-2 text-xs text-tideline-slate">
              The agent sends the key in the header <code className="tideline-mono">Authorization: Bearer …</code> to <span className="tideline-mono">{apiUrl("/tracker/items")}</span>.
            </p>
          </section>
        )}

        <div className="grid min-w-0 items-start gap-6 lg:grid-cols-[minmax(18rem,24rem)_minmax(0,1fr)]">
          <form onSubmit={create} aria-label="New API key" className={`${tidelineCardClass} p-5`}>
            <TextField label="Name of the key" value={name} maxLength={80} error={fe.errors.name}
              placeholder="For example: builder agent" onChange={(e) => { fe.clearField("name"); setName(e.target.value); }} />
            <Button className={tidelinePrimaryButtonClass} disabled={busy}>{busy ? "Creating…" : "Create key"}</Button>
          </form>

          <ul aria-label="API keys" className={`divide-y divide-tideline-line ${tidelineCardClass}`}>
            {keys?.map((k) => (
              <li key={k.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className={`font-medium ${k.revokedAt ? "text-tideline-muted line-through" : "text-tideline-abyss"}`}>{k.name}</span>
                    <span className="tideline-mono tideline-tabular text-sm text-tideline-muted">ends in {k.hint}</span>
                  </div>
                  <div className="tideline-tabular mt-1 text-xs text-tideline-muted">
                    Created by {k.createdByName} on {formatMoment(k.createdAt)} · {k.lastUsedAt ? `last used ${formatMoment(k.lastUsedAt)}` : "never used"}
                    {k.revokedAt && <> · revoked by {k.revokedByName} on {formatMoment(k.revokedAt)}</>}
                  </div>
                </div>
                {!k.revokedAt && (
                  <Button type="button" size="sm" variant="secondary" className={tidelineSecondaryButtonClass} onClick={() => void revoke(k)}>
                    Revoke
                  </Button>
                )}
              </li>
            ))}
            {keys === null && <li className="px-4 py-3 text-sm text-tideline-muted">Loading…</li>}
            {keys?.length === 0 && <li className="px-4 py-3 text-sm text-tideline-muted">No keys yet.</li>}
          </ul>
        </div>
      </div>
    </PageShell>
  );
}
