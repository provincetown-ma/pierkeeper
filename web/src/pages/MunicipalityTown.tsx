import { useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverField, serverMessage } from "../lib/apiCall";
import { useFormErrors } from "../lib/formErrors";
import { useFrameTowns } from "../map/MapFrame";
import { Button } from "../ui/Button";
import { SaveButton } from "../ui/SaveButton";
import { TextField } from "../ui/TextField";

type Detail = components["schemas"]["MunicipalityDetail"];
type Town = components["schemas"]["TownRef"];
type TownBody = components["schemas"]["SetMunicipalityTownRequest"];

/** A town as people write it: "Provincetown, MA". */
export function townLabel(t: Pick<Town, "name" | "state">): string {
  return `${t.name}, ${t.state}`;
}

/**
 * The municipality's town on the map of New England (super admin). Search the Census towns,
 * link one, remove the link, and set the town's website (stored on the town). Two sibling
 * forms, never one inside the other (convention 19). The parent remounts this card when the
 * linked town changes (`key`), so the website field starts from that town.
 */
export function MunicipalityTown({ m, onSaved }: { m: Detail; onSaved: (d: Detail) => void }) {
  const flash = useFlash();
  const fe = useFormErrors();
  const { refreshTowns } = useFrameTowns();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Town[] | null>(null);
  const [busy, setBusy] = useState(false);
  const savedWebsite = m.town?.website ?? "";
  const [website, setWebsite] = useState(savedWebsite);

  /** Run the search. The server drops commas and repeated spaces, so the 2-letter check does too. */
  async function runSearch() {
    const q = query.replace(/,/g, " ").split(/\s+/).filter(Boolean).join(" ");
    if ([...q].length < 2) {
      fe.setFieldError("townQuery", "Type at least 2 letters of the town's name.");
      return;
    }
    const res = await apiCall(() => api.GET("/admin/towns", { params: { query: { q } } }), { flash });
    if (res.response.ok) setResults(res.data ?? []);
  }

  async function search(e: FormEvent) {
    e.preventDefault();
    fe.clearField("townQuery");
    await runSearch();
  }

  async function put(body: TownBody, success: string) {
    setBusy(true);
    try {
      let taken = false;
      await apiCall(
        () =>
          api.PUT("/admin/tenants/{id}/town", {
            params: { path: { id: m.id } },
            body,
          }),
        {
          flash,
          success,
          onSuccess: (d) => {
            if (d) onSaved(d);
            refreshTowns();
          },
          onError: (status, err) => {
            if (status === 409) taken = true;
            if (serverField(err) !== "website") return false;
            fe.setFieldError("townWebsite", serverMessage(err) ?? "Check the website.");
            return true;
          },
        },
      );
      // The town is taken: search again so the row shows "Used by …" and not a Link button.
      if (taken && body.townGeoid) await runSearch();
    } catch {
      flash.error("Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  function saveWebsite(e: FormEvent) {
    e.preventDefault();
    if (!m.town) return;
    fe.clearField("townWebsite");
    void put({ townGeoid: m.town.geoid, website: website.trim() }, "Website saved.");
  }

  return (
    <div className="rounded-xl border bg-white p-5 space-y-4">
      <h2 className="font-semibold text-slate-700">Town on the map</h2>
      {m.town ? (
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-slate-700">
            This municipality is <strong>{townLabel(m.town)}</strong> on the map.
          </p>
          <Button
            variant="secondary"
            size="sm"
            disabled={busy}
            onClick={() => void put({ townGeoid: null }, "The link to the town is removed.")}
          >
            Remove the link
          </Button>
        </div>
      ) : (
        <p className="text-sm text-slate-500">No town is linked.</p>
      )}

      <form onSubmit={search} role="search" className="flex gap-2 items-start">
        <div className="flex-1">
          <TextField
            label="Town name"
            id="muni-townQuery"
            type="search"
            maxLength={100}
            value={query}
            onChange={(e) => {
              fe.clearField("townQuery");
              setQuery(e.target.value);
            }}
            placeholder="Provincetown, MA"
            error={fe.errors.townQuery}
          />
        </div>
        <Button type="submit" className="mt-7">
          Search
        </Button>
      </form>

      <div aria-live="polite">
        {results !== null &&
          (results.length === 0 ? (
            <p className="text-sm text-slate-400">No town has that name.</p>
          ) : (
            <ul className="divide-y border rounded-lg">
              {results.map((t) => (
                <li key={t.geoid} className="flex items-center justify-between px-3 py-2">
                  <span className="text-slate-800">
                    {townLabel(t)}
                    {t.hidden ? <span className="text-xs text-slate-400"> (hidden)</span> : null}
                  </span>
                  {m.town?.geoid === t.geoid ? (
                    <span className="text-xs text-slate-400">Linked</span>
                  ) : t.municipalitySlug ? (
                    <span className="text-xs text-slate-400">Used by /{t.municipalitySlug}</span>
                  ) : (
                    <Button
                      size="sm"
                      aria-label={`Link ${townLabel(t)}`}
                      disabled={busy}
                      onClick={() =>
                        void put({ townGeoid: t.geoid }, `${townLabel(t)} is linked to this municipality.`)
                      }
                    >
                      Link
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          ))}
      </div>

      {m.town && (
        <form onSubmit={saveWebsite} className="space-y-2">
          <TextField
            label="Town website"
            id="muni-townWebsite"
            inputMode="url"
            maxLength={300}
            value={website}
            onChange={(e) => {
              fe.clearField("townWebsite");
              setWebsite(e.target.value);
            }}
            placeholder="https://www.provincetown-ma.gov"
            error={fe.errors.townWebsite}
          />
          <SaveButton dirty={website.trim() !== savedWebsite} busy={busy} label="Save website" />
        </form>
      )}
    </div>
  );
}
