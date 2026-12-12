import { useCallback, useRef, useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import {
  AUTHORITY_CARD_CLASS,
  AUTHORITY_PRIMARY_BUTTON_CLASS,
  AUTHORITY_SECONDARY_BUTTON_CLASS,
} from "../authorities/AuthorityBadges";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverField, serverMessage } from "../lib/apiCall";
import { useFormErrors } from "../lib/formErrors";
import { useAutosave } from "../lib/useAutosave";
import { useFrameTowns } from "../map/MapFrame";
import { Button } from "../ui/Button";
import { SaveStatus } from "../ui/SaveStatus";
import { TextField } from "../ui/TextField";

type Detail = components["schemas"]["MunicipalityDetail"];
type Town = components["schemas"]["TownRef"];
type TownBody = components["schemas"]["SetMunicipalityTownRequest"];

/** A town as people write it: "Provincetown, MA". */
export function townLabel(t: Pick<Town, "name" | "state">): string {
  return `${t.name}, ${t.state}`;
}

function validWebsite(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed === "") return true;
  if (trimmed.length > 300) return false;
  try {
    const url = new URL(trimmed);
    return (url.protocol === "http:" || url.protocol === "https:") && Boolean(url.host);
  } catch {
    return false;
  }
}

/**
 * The Authority's town on the map of New England (super admin). Search the Census towns,
 * link one, and set the town website (stored on the town). Two sibling forms, never one
 * inside the other (convention 19). The parent remounts this card when the linked town
 * changes (`key`), so the website field starts from that town.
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
  const websiteRef = useRef(savedWebsite);
  const savedWebsiteRef = useRef(savedWebsite);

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

  const validateWebsite = useCallback((): boolean => {
    if (!validWebsite(websiteRef.current)) {
      fe.setFieldError(
        "townWebsite",
        "Enter the full address of the website, for example https://www.provincetown-ma.gov.",
      );
      return false;
    }
    return true;
  }, [fe]);

  const saveWebsite = useCallback(async () => {
    if (!m.town) return { ok: true };
    const trimmed = websiteRef.current.trim();
    if (trimmed === savedWebsiteRef.current) return { ok: true };
    fe.clearField("townWebsite");
    try {
      const res = await api.PUT("/admin/tenants/{id}/town", {
        params: { path: { id: m.id } },
        body: { townGeoid: m.town.geoid, website: trimmed },
      });
      if (!res.response.ok || !res.data) {
        const msg = serverMessage(res.error) ?? "Could not save town website.";
        if (serverField(res.error) === "website") {
          fe.setFieldError("townWebsite", msg);
          return { ok: false, error: "Could not save town website." };
        }
        return { ok: false, error: msg };
      }
      const kept = res.data.town?.website ?? "";
      savedWebsiteRef.current = kept;
      onSaved(res.data);
      refreshTowns();
      if (websiteRef.current.trim() === trimmed) {
        websiteRef.current = kept;
        setWebsite(kept);
      }
      return { ok: true };
    } catch {
      return { ok: false, error: "Could not save town website." };
    }
  }, [fe, m.id, m.town, onSaved, refreshTowns]);

  const websiteAutosave = useAutosave({
    save: saveWebsite,
    validate: validateWebsite,
    enabled: !!m.town,
  });

  return (
    <div className={`${AUTHORITY_CARD_CLASS} space-y-4 p-5`}>
      <h2 className="font-semibold text-tideline-abyss">Town on the map</h2>
      {m.town ? (
        <p className="text-sm text-tideline-slate">
          This Authority is <strong className="text-tideline-abyss">{townLabel(m.town)}</strong> on the map.
        </p>
      ) : (
        <p className="text-sm text-tideline-muted">No town is linked.</p>
      )}

      <form onSubmit={search} role="search" className="flex flex-col gap-2 sm:flex-row sm:items-start">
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
        <Button type="submit" variant="secondary" className={`sm:mt-7 ${AUTHORITY_SECONDARY_BUTTON_CLASS}`}>
          Search
        </Button>
      </form>

      <div aria-live="polite">
        {results !== null &&
          (results.length === 0 ? (
            <p className="text-sm text-tideline-muted">No town has that name.</p>
          ) : (
            <ul className="divide-y divide-tideline-line rounded-lg border border-tideline-line bg-tideline-paper">
              {results.map((t) => (
                <li key={t.geoid} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <span className="text-tideline-abyss">
                    {townLabel(t)}
                    {t.hidden ? <span className="text-xs text-tideline-muted"> (hidden)</span> : null}
                  </span>
                  {m.town?.geoid === t.geoid ? (
                    <span className="text-xs text-tideline-muted">Linked</span>
                  ) : t.municipalitySlug ? (
                    <span className="tideline-mono text-xs text-tideline-muted">Used by /{t.municipalitySlug}</span>
                  ) : (
                    <Button
                      size="sm"
                      aria-label={`Link ${townLabel(t)}`}
                      disabled={busy}
                      className={AUTHORITY_PRIMARY_BUTTON_CLASS}
                      onClick={() =>
                        void put({ townGeoid: t.geoid }, `${townLabel(t)} is linked to this Authority.`)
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
        <form
          aria-label="Edit town website"
          onSubmit={(e) => {
            e.preventDefault();
            void websiteAutosave.flush();
          }}
          className="space-y-2"
        >
          <TextField
            label="Town website"
            id="muni-townWebsite"
            inputMode="url"
            maxLength={300}
            value={website}
            onChange={(e) => {
              const val = e.target.value;
              fe.clearField("townWebsite");
              websiteRef.current = val;
              setWebsite(val);
              websiteAutosave.schedule();
            }}
            onBlur={() => void websiteAutosave.flush()}
            placeholder="https://www.provincetown-ma.gov"
            error={fe.errors.townWebsite}
          />
          <SaveStatus
            status={websiteAutosave.status}
            error={websiteAutosave.error}
            onRetry={() => void websiteAutosave.retry()}
          />
        </form>
      )}
    </div>
  );
}
