import { useCallback, useEffect, useRef, useState } from "react";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { PageShell } from "../ui/PageShell";
import { SaveStatus } from "../ui/SaveStatus";
import { Button } from "../ui/Button";
import { useAutosave } from "../lib/useAutosave";

type TownPolicy = components["schemas"]["TownTwoFactorPolicy"];
type ApiError = { message?: string } | undefined;

// PlatformTwoFactor is the console list of the two-factor policy of every town (#635). A super
// user sets the same two switches as the town's "Sign-in security" page. Each switch saves at
// once. The server logs each change in the platform audit and in the town's Logbook.
export default function PlatformTwoFactor() {
  usePageTitle("Two-factor sign-in");
  const [towns, setTowns] = useState<TownPolicy[] | null>(null);
  const [loadError, setLoadError] = useState(false);

  const load = useCallback(async () => {
    setLoadError(false);
    const { data, response } = await api.GET("/admin/platform/two-factor");
    if (response.ok && data) setTowns(data);
    else setLoadError(true);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <PageShell
      title="Two-factor sign-in"
      subtitle="Choose who must use two-factor sign-in in each town. Super users always need two-factor sign-in."
    >
      {loadError && (
        <div role="alert" className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <span>We could not load the towns.</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => void load()}>
            Retry
          </Button>
        </div>
      )}
      {towns && towns.length === 0 && <p className="text-sm text-tideline-slate">There are no towns yet.</p>}
      {towns && towns.length > 0 && (
        <ul className="tideline-surface divide-y divide-tideline-line rounded-xl border border-tideline-line">
          {towns.map((t) => (
            <TownRow key={t.tenantId} town={t} />
          ))}
        </ul>
      )}
    </PageShell>
  );
}

// TownRow holds the two switches of one town and its own save state.
function TownRow({ town }: { town: TownPolicy }) {
  const [policy, setPolicy] = useState({ employees: town.employees, customers: town.customers });
  const draftRef = useRef(policy);
  const autosave = useAutosave({
    save: async () => {
      const { data, error, response } = await api.PUT("/admin/platform/two-factor/{tenantId}", {
        params: { path: { tenantId: town.tenantId } },
        body: draftRef.current,
      });
      if (!response.ok || !data) return { ok: false, error: (error as ApiError)?.message };
      return { ok: true };
    },
  });

  function change(next: { employees: boolean; customers: boolean }) {
    draftRef.current = next;
    setPolicy(next);
    void autosave.saveNow();
  }

  return (
    <li className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between" aria-label={town.name}>
      <div className="min-w-0">
        <div className="font-medium text-tideline-abyss">{town.name}</div>
        <div className="tideline-mono text-xs text-tideline-slate">/{town.slug}</div>
      </div>
      <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-5">
        <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-tideline-abyss sm:min-h-9">
          <input
            type="checkbox"
            className="h-4 w-4 accent-tideline-magenta"
            checked={policy.employees}
            onChange={(e) => change({ ...draftRef.current, employees: e.target.checked })}
          />
          Staff
        </label>
        <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-tideline-abyss sm:min-h-9">
          <input
            type="checkbox"
            className="h-4 w-4 accent-tideline-magenta"
            checked={policy.customers}
            onChange={(e) => change({ ...draftRef.current, customers: e.target.checked })}
          />
          Customers
        </label>
        <SaveStatus status={autosave.status} error={autosave.error} onRetry={() => void autosave.retry()} />
      </div>
    </li>
  );
}
